use serde::{Deserialize, Serialize};
use serde_json::Value;
use waki::{Client, Response};

#[derive(Serialize)]
pub struct Request {
    pub model: String,
    pub max_tokens: u32,
    pub system: Vec<Value>,
    pub tools: Vec<Value>,
    pub messages: Vec<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream: Option<bool>,
}

#[derive(Deserialize, Debug, Default, Clone)]
pub struct Usage {
    #[serde(default)]
    pub input_tokens: u32,
    #[serde(default)]
    pub output_tokens: u32,
    #[serde(default)]
    pub cache_creation_input_tokens: u32,
    #[serde(default)]
    pub cache_read_input_tokens: u32,
}

pub fn call_stream(api_key: &str, req: &Request) -> Result<Response, String> {
    let resp = Client::new()
        .post("https://api.anthropic.com/v1/messages")
        .headers([
            ("x-api-key", api_key),
            ("anthropic-version", "2023-06-01"),
            ("content-type", "application/json"),
            ("accept", "text/event-stream"),
        ])
        .json(req)
        .send()
        .map_err(|e| format!("request failed: {e}"))?;

    let status = resp.status_code();
    if status != 200 {
        let body = resp.body().map_err(|e| format!("read body: {e}"))?;
        return Err(format!(
            "api {}: {}",
            status,
            String::from_utf8_lossy(&body)
        ));
    }
    Ok(resp)
}
