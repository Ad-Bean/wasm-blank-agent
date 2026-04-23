# wasm-blank-agent

A small AI agent compiled to a **WASI 0.2 component**. Written in Rust, runs on `wasmtime`, drives a tool-use loop against the Anthropic Messages API.

- **Target:** `wasm32-wasip2` (Component Model, canonical `wasi:http` / `wasi:cli` / `wasi:filesystem` / `wasi:clocks`)
- **Agent:** multi-turn tool-use loop with prompt caching (`cache_control: ephemeral` on system prompt + tool definitions)
- **Model:** `claude-sonnet-4-6` by default, override via `AGENT_MODEL`
- **Binary size:** ~508 KB as-built; ~300 KB after `wasm-opt -Oz`

## Prerequisites

| Tool                    | Install                                                                        | Purpose                    |
| ----------------------- | ------------------------------------------------------------------------------ | -------------------------- |
| Rust stable (≥ 1.82)    | `rustup toolchain install stable`                                              | Compiler                   |
| `wasm32-wasip2` target  | `rustup target add wasm32-wasip2`                                              | WASI 0.2 codegen           |
| `wasmtime`              | `curl https://wasmtime.dev/install.sh -sSf \| bash`                            | Running the component      |
| `just` _(optional)_     | `cargo install just`                                                           | Task runner (loads `.env`) |
| `wasm-opt` _(optional)_ | [binaryen release](https://github.com/WebAssembly/binaryen/releases) on `PATH` | `-Oz` size pass            |

Rust 1.82+ emits a valid WASI 0.2 component natively, so `cargo-component` is not needed.

## Quick start

```sh
cp .env.example .env
$EDITOR .env                                # set ANTHROPIC_API_KEY

just build                                   # produces agent.wasm
just run "what time is it, and compute 17 * 23"
```

Without `just`:

```sh
set -a; source .env; set +a
cargo build --release
wasmtime run -S http -S inherit-env --dir=. \
    target/wasm32-wasip2/release/wasm-blank-agent.wasm \
    "what time is it, and compute 17 * 23"
```

## Project layout

```
.
├── Cargo.toml            # deps + release profile (fat LTO, strip, panic=abort)
├── rust-toolchain.toml   # pins stable + wasm32-wasip2
├── .cargo/config.toml    # default --target wasm32-wasip2
├── src/
│   ├── main.rs           # entry: reads prompt from argv or stdin
│   ├── agent.rs          # tool-use loop (max 10 iterations)
│   ├── anthropic.rs      # Messages API types + HTTP call via waki
│   └── tools.rs          # tool schemas + local dispatch
└── justfile              # build / run / check / clean
```

## How it works

1. `main.rs` reads the prompt from argv (or stdin) and `ANTHROPIC_API_KEY` from `wasi:cli/environment`.
2. `agent::run` seeds `messages` and enters the loop. Each iteration `POST`s to `https://api.anthropic.com/v1/messages` via `waki` (a thin wrapper over `wasi:http/outgoing-handler`).
3. If `stop_reason == "tool_use"`, each `tool_use` block is dispatched through `tools::exec`, the outputs are appended as `tool_result` blocks in a `user` message, and the loop continues.
4. If `stop_reason == "end_turn"`, the assistant text is printed to stdout; intermediate tool traces and per-iter token accounting go to stderr.

Per-iter stderr line:

```
[iter 0] in=412 out=87 cache_read=0 cache_write=389
[iter 1] in=512 out=24 cache_read=389 cache_write=0   ← cache hit
```

## Built-in tools

| Tool         | WASI capability           | What it does                              |
| ------------ | ------------------------- | ----------------------------------------- |
| `get_time`   | `wasi:clocks/wall-clock`  | Current UTC time as ISO-8601              |
| `calculator` | pure compute (`evalexpr`) | Evaluates arithmetic expressions          |
| `read_file`  | `wasi:filesystem`         | Reads a text file under the `--dir` grant |

Adding a new tool is a one-function change in [src/tools.rs](src/tools.rs) — append to `definitions()` and add a match arm in `exec()`.

## Configuration

| Env var             | Default             | Notes                                          |
| ------------------- | ------------------- | ---------------------------------------------- |
| `ANTHROPIC_API_KEY` | _(required)_        | Loaded via `-S inherit-env` or `--env`         |
| `AGENT_MODEL`       | `claude-sonnet-4-6` | Any Anthropic model id, e.g. `claude-opus-4-7` |

With `just`, `.env` is auto-loaded (`set dotenv-load := true`) and passed through to the WASM guest via `wasmtime -S inherit-env`.

## Optimizations

| Layer                | What                                                                                                   | Effect                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Rust release profile | `opt-level="s"`, fat LTO, `codegen-units=1`, `strip=symbols`, `panic="abort"`, `overflow-checks=false` | Smallest Rust-native WASM                     |
| Native target        | `wasm32-wasip2` (Component Model)                                                                      | Latest WASI, no `cargo-component` glue        |
| Post-pass            | `wasm-opt -Oz`                                                                                         | ~30% additional shrink when available         |
| API                  | `cache_control: ephemeral` on system prompt + last tool                                                | Second-through-Nth API call hits prompt cache |
| Loop                 | Hard cap at 10 iterations                                                                              | Bounds cost / prevents runaway tool loops     |

## Development

```sh
just check       # cargo check
just build       # release build; runs wasm-opt if present
just run <p...>  # run agent under wasmtime
just size        # show pre/post-wasm-opt sizes
just clean       # cargo clean + rm agent.wasm
```

## Security notes

- `wasmtime` denies env/FS/network by default. The `run` recipe explicitly grants `-S http -S inherit-env --dir=.` — tighten these if you're running an untrusted prompt.
- `ANTHROPIC_API_KEY` only crosses the host/guest boundary when `-S inherit-env` is passed; swap it for `--env ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY` if you want to forward nothing else.
- `read_file` is scoped by the `--dir` grant — the WASM sandbox cannot see files outside it.
