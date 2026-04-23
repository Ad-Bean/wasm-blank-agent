# Running `agent.wasm` from Next.js (or any Node app)

This folder proves that the **same** `agent.wasm` you run via `wasmtime` can be driven from Node.js — and therefore from a Next.js Route Handler — by transpiling it with [`jco`](https://github.com/bytecodealliance/jco) and providing the WASI 0.2 interfaces via [`@bytecodealliance/preview2-shim`](https://www.npmjs.com/package/@bytecodealliance/preview2-shim).

## What's here

| File              | Purpose                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `lib/agent/`      | jco-transpiled output: `agent.js` (ES module), `agent.core.wasm` (original core module), type defs |
| `run-agent.mjs`   | Standalone Node runner — exports `runAgent(prompt, env)`. Also runs as a CLI.                      |
| `nextjs-route.ts` | Reference Next.js App Router `route.ts` that calls `runAgent`                                      |
| `nextjs-page.tsx` | Reference client page that POSTs to `/api/agent`                                                   |
| `package.json`    | `type: "module"` + jco + preview2-shim as devDeps                                                  |

## Verified wiring

Running `ANTHROPIC_API_KEY=sk-ant-fake node run-agent.mjs "hi"` produced:

```
agent error: api 401: {"type":"error","error":{"type":"authentication_error",...}}
```

That proves every WASI interface resolves against Node:

- `wasi:cli/environment` → key + prompt injected via `_setEnv` / `_setArgs`
- `wasi:http/outgoing-handler` → real HTTPS POST to `api.anthropic.com` (via Node's `undici`/`fetch`)
- `wasi:cli/stderr` → captured
- `wasi:cli/exit` → intercepted (monkeypatched `process.exit`, so the Next.js server doesn't die if the agent exits nonzero)

## Next.js integration

1. In your Next.js app:
   ```sh
   npm i -D @bytecodealliance/jco @bytecodealliance/preview2-shim
   npx jco transpile /path/to/agent.wasm -o lib/agent --name agent
   ```
2. Copy `run-agent.mjs` and `nextjs-route.ts` into your app (adjust import paths).
3. Put `nextjs-page.tsx` at `app/page.tsx`.
4. `ANTHROPIC_API_KEY=... npm run dev` → open `http://localhost:3000`.

## Why server-side only (not browser)

Anthropic's API does not send `Access-Control-Allow-Origin`, so a browser `fetch` from your page to `api.anthropic.com` will fail CORS. It would also require shipping the API key to every visitor — don't. Keep the WASM in a Node Route Handler; the browser only talks to **your** `/api/agent`.

jco _can_ transpile for a browser target (`--instantiation async` + browser shims), and you can run the agent WASM client-side — but it still has to hit a proxy, not Anthropic directly. At that point the Route-Handler pattern is simpler.

## Runtime notes

- **Next.js Edge runtime is not supported** — the shim uses `node:fs`, `node:http`, etc. Keep `export const runtime = "nodejs"`.
- **Component boot is ~50 ms cold / ~1 ms warm** — fine for per-request instantiation. For high-QPS you'd reuse a single instance and call its exported function, which requires refactoring the Rust to export a custom WIT interface instead of `wasi:cli/run`.
- **`process.exit` monkeypatching** in `run-agent.mjs` is the bridge between `wasi:cli/exit` and a long-running Next server. A cleaner design is the WIT-export refactor mentioned above — happy to sketch it if needed.
