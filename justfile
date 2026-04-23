set dotenv-load := true

default: build

# Build the wasm component. Runs wasm-opt -Oz if available; otherwise skips it with a warning.
build:
    cargo build --release
    @if command -v wasm-opt >/dev/null 2>&1; then \
        wasm-opt -Oz --enable-bulk-memory --enable-reference-types \
            -o agent.wasm target/wasm32-wasip2/release/wasm-blank-agent.wasm; \
    else \
        echo "note: wasm-opt not found on PATH — skipping -Oz size pass" >&2; \
        echo "      install from https://github.com/WebAssembly/binaryen/releases for smaller binaries" >&2; \
        cp target/wasm32-wasip2/release/wasm-blank-agent.wasm agent.wasm; \
    fi
    @ls -lh agent.wasm

check:
    cargo check

# Run the agent under wasmtime. Requires ANTHROPIC_API_KEY in the shell env.
run *prompt:
    wasmtime run -S http -S inherit-env --dir=. agent.wasm {{prompt}}

size:
    @ls -lh target/wasm32-wasip2/release/wasm-blank-agent.wasm agent.wasm 2>/dev/null || true

clean:
    cargo clean
    rm -f agent.wasm
