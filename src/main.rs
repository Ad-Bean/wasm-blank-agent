mod agent;
mod anthropic;
mod tools;

use std::io::{self, Read};

fn main() {
    let api_key = match std::env::var("ANTHROPIC_API_KEY") {
        Ok(k) if !k.is_empty() => k,
        _ => {
            eprintln!("error: ANTHROPIC_API_KEY is not set in the WASM environment");
            eprintln!("hint: pass -S inherit-env or --env ANTHROPIC_API_KEY=... to wasmtime");
            std::process::exit(1);
        }
    };

    let args: Vec<String> = std::env::args().skip(1).collect();
    let prompt = if args.is_empty() {
        let mut buf = String::new();
        if io::stdin().read_to_string(&mut buf).is_err() || buf.trim().is_empty() {
            eprintln!("usage: agent <prompt>   (or pipe the prompt on stdin)");
            std::process::exit(1);
        }
        buf
    } else {
        args.join(" ")
    };

    if let Err(e) = agent::run(&api_key, prompt.trim()) {
        eprintln!("agent error: {e}");
        std::process::exit(1);
    }
}
