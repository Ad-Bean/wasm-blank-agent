use serde_json::{Value, json};

pub fn definitions() -> Vec<Value> {
    let mut tools = vec![
        json!({
            "name": "get_time",
            "description": "Returns the current UTC time in ISO-8601 format.",
            "input_schema": {"type": "object", "properties": {}, "required": []}
        }),
        json!({
            "name": "calculator",
            "description": "Evaluates a basic arithmetic expression such as '(2+3)*4'. Returns the result as a string.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "expression": {"type": "string", "description": "Arithmetic expression to evaluate."}
                },
                "required": ["expression"]
            }
        }),
        json!({
            "name": "read_file",
            "description": "Reads a text file at the given path (relative to the wasmtime --dir grant).",
            "input_schema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "File path to read."}
                },
                "required": ["path"]
            }
        }),
    ];
    if let Some(last) = tools.last_mut() {
        last["cache_control"] = json!({"type": "ephemeral"});
    }
    tools
}

pub fn exec(name: &str, input: &Value) -> String {
    match name {
        "get_time" => get_time(),
        "calculator" => {
            let expr = input.get("expression").and_then(|v| v.as_str()).unwrap_or("");
            match meval::eval_str(expr) {
                Ok(v) => format_num(v),
                Err(e) => format!("error: {e}"),
            }
        }
        "read_file" => {
            let path = input.get("path").and_then(|v| v.as_str()).unwrap_or("");
            match std::fs::read_to_string(path) {
                Ok(s) => s,
                Err(e) => format!("error: {e}"),
            }
        }
        _ => format!("unknown tool: {name}"),
    }
}

fn format_num(v: f64) -> String {
    if v.is_nan() || v.is_infinite() {
        return v.to_string();
    }
    if v.fract() == 0.0 && v.abs() < 1e16 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

fn get_time() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let tod = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        y,
        m,
        d,
        tod / 3600,
        (tod % 3600) / 60,
        tod % 60
    )
}

// Howard Hinnant's civil_from_days — avoids pulling in a date crate.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (y, m as u32, d as u32)
}
