1. Replace process.exit monkeypatch with a custom WIT export — refactor the Rust to export run: func(prompt: string) -> result<string, string> via cargo-component + wit-bindgen. Eliminates the last ugly host-side patch.
2. Multi-turn conversation — client holds messages[], sends the whole transcript on each POST. The Rust loop already supports arbitrary histories; zero server change.
3. wasm-opt -Oz — shrink 432 KB → ~280 KB. Two-minute task when you can install the binary.
4. next build && next start smoke test — the turbopackIgnore magic comments work in dev; we should verify they survive the prod bundle too.
5. Cross the 1024-token prompt-cache threshold — add a longer system prompt or more tools; second-iter input-token cost drops ~10×.
6. Verify zero deprecated deps — nom v1.2.4 shows a future-rejection warning. meval transitively depends on it; might swap to a maintained evaluator later.
