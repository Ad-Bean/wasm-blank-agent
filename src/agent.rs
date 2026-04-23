use crate::anthropic::{self, Request, Usage};
use crate::tools;
use serde_json::{Value, json};
use std::io::Write;

const DEFAULT_MODEL: &str = "claude-sonnet-4-6";
const MAX_TOKENS: u32 = 1024;
const MAX_ITERS: usize = 10;

const SYSTEM_PROMPT: &str = "You are a helpful AI agent running inside a WebAssembly component. \
Use the provided tools when they can answer part of the user's request. Be concise.";

pub fn run(api_key: &str, prompt: &str) -> Result<(), String> {
    let model = std::env::var("AGENT_MODEL").unwrap_or_else(|_| DEFAULT_MODEL.to_string());

    let system = vec![json!({
        "type": "text",
        "text": SYSTEM_PROMPT,
        "cache_control": {"type": "ephemeral"}
    })];
    let tool_defs = tools::definitions();

    let mut messages: Vec<Value> = vec![json!({"role": "user", "content": prompt})];

    for iter in 0..MAX_ITERS {
        let req = Request {
            model: model.clone(),
            max_tokens: MAX_TOKENS,
            system: system.clone(),
            tools: tool_defs.clone(),
            messages: messages.clone(),
            stream: Some(true),
        };
        let resp = anthropic::call_stream(api_key, &req)?;

        let (assistant_content, stop_reason, usage) = consume_stream(resp, iter)?;

        eprintln!(
            "[iter {}] in={} out={} cache_read={} cache_write={}",
            iter,
            usage.input_tokens,
            usage.output_tokens,
            usage.cache_read_input_tokens,
            usage.cache_creation_input_tokens
        );

        messages.push(json!({"role": "assistant", "content": assistant_content.clone()}));

        match stop_reason.as_str() {
            "end_turn" | "stop_sequence" => {
                // text already streamed to stdout inside consume_stream
                println!();
                return Ok(());
            }
            "tool_use" => {
                let mut results: Vec<Value> = Vec::new();
                for block in &assistant_content {
                    if block.get("type").and_then(|v| v.as_str()) != Some("tool_use") {
                        continue;
                    }
                    let id = block.get("id").and_then(|v| v.as_str()).unwrap_or("");
                    let name = block.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    let empty = json!({});
                    let input = block.get("input").unwrap_or(&empty);
                    eprintln!("[tool] {name} {input}");
                    let output = tools::exec(name, input);
                    results.push(json!({
                        "type": "tool_result",
                        "tool_use_id": id,
                        "content": output,
                    }));
                }
                messages.push(json!({"role": "user", "content": results}));
            }
            other => return Err(format!("unexpected stop_reason: {other}")),
        }
    }

    Err(format!("agent exceeded {MAX_ITERS} iterations without end_turn"))
}

/// Consumes an SSE stream from the Messages API, streaming text deltas to
/// stdout as they arrive and reconstructing the full assistant message.
fn consume_stream(
    resp: waki::Response,
    _iter: usize,
) -> Result<(Vec<Value>, String, Usage), String> {
    let mut buf: Vec<u8> = Vec::new();
    let mut blocks: Vec<Value> = Vec::new();
    let mut current_block: Option<Value> = None;
    let mut current_text = String::new();
    let mut current_tool_json = String::new();
    let mut stop_reason = String::new();
    let mut usage = Usage::default();
    let mut stdout = std::io::stdout().lock();

    loop {
        let chunk = resp
            .chunk(4096)
            .map_err(|e| format!("stream read: {e}"))?;
        let chunk = match chunk {
            Some(c) if c.is_empty() => continue,
            Some(c) => c,
            None => break,
        };
        buf.extend_from_slice(&chunk);

        while let Some(pos) = find_boundary(&buf) {
            let event_bytes: Vec<u8> = buf.drain(..pos).collect();
            // Skip the \n\n (or \r\n\r\n) that follows.
            let skip = if buf.starts_with(b"\r\n\r\n") { 4 } else { 2 };
            buf.drain(..skip.min(buf.len()));

            let Ok(event_str) = std::str::from_utf8(&event_bytes) else {
                continue;
            };

            let mut event_type = "";
            let mut data = "";
            for line in event_str.lines() {
                if let Some(v) = line.strip_prefix("event: ") {
                    event_type = v;
                } else if let Some(v) = line.strip_prefix("data: ") {
                    data = v;
                }
            }
            if data.is_empty() {
                continue;
            }

            let parsed: Value = match serde_json::from_str(data) {
                Ok(v) => v,
                Err(_) => continue,
            };

            match event_type {
                "content_block_start" => {
                    if let Some(block) = parsed.get("content_block") {
                        current_block = Some(block.clone());
                        current_text.clear();
                        current_tool_json.clear();
                    }
                }
                "content_block_delta" => {
                    if let Some(delta) = parsed.get("delta") {
                        match delta.get("type").and_then(|v| v.as_str()) {
                            Some("text_delta") => {
                                if let Some(t) = delta.get("text").and_then(|v| v.as_str()) {
                                    current_text.push_str(t);
                                    let _ = stdout.write_all(t.as_bytes());
                                    let _ = stdout.flush();
                                }
                            }
                            Some("input_json_delta") => {
                                if let Some(pj) =
                                    delta.get("partial_json").and_then(|v| v.as_str())
                                {
                                    current_tool_json.push_str(pj);
                                }
                            }
                            _ => {}
                        }
                    }
                }
                "content_block_stop" => {
                    if let Some(mut block) = current_block.take() {
                        match block.get("type").and_then(|v| v.as_str()) {
                            Some("text") => {
                                block["text"] = json!(current_text);
                                current_text.clear();
                            }
                            Some("tool_use") => {
                                let input: Value = serde_json::from_str(&current_tool_json)
                                    .unwrap_or_else(|_| json!({}));
                                block["input"] = input;
                                current_tool_json.clear();
                            }
                            _ => {}
                        }
                        blocks.push(block);
                    }
                }
                "message_delta" => {
                    if let Some(d) = parsed.get("delta") {
                        if let Some(sr) = d.get("stop_reason").and_then(|v| v.as_str()) {
                            stop_reason = sr.to_string();
                        }
                    }
                    if let Some(u) = parsed.get("usage") {
                        if let Some(n) = u.get("output_tokens").and_then(|v| v.as_u64()) {
                            usage.output_tokens = n as u32;
                        }
                        if let Some(n) = u.get("input_tokens").and_then(|v| v.as_u64()) {
                            usage.input_tokens = n as u32;
                        }
                    }
                }
                "message_start" => {
                    if let Some(u) = parsed.get("message").and_then(|m| m.get("usage")) {
                        if let Ok(parsed_usage) = serde_json::from_value::<Usage>(u.clone()) {
                            usage = parsed_usage;
                        }
                    }
                }
                _ => {}
            }
        }
    }

    Ok((blocks, stop_reason, usage))
}

fn find_boundary(buf: &[u8]) -> Option<usize> {
    for i in 0..buf.len().saturating_sub(1) {
        if &buf[i..i + 2] == b"\n\n" {
            return Some(i);
        }
        if i + 4 <= buf.len() && &buf[i..i + 4] == b"\r\n\r\n" {
            return Some(i);
        }
    }
    None
}
