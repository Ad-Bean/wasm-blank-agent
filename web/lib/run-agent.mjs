// Spawns a worker thread per agent invocation. Because the WASI preview2-shim
// uses synckit to implement blocking I/O (Atomics.wait on SharedArrayBuffer),
// running the WASM on the main thread would block Next.js's HTTP response
// flush pipeline. Putting the WASM in a worker keeps the main event loop alive
// so each postMessage below results in a real wire-level flush.
//
// Public API (unchanged):
//   runAgent(prompt, env)                -> { exitCode, stdout, stderr }
//   runAgentStream(prompt, env, onEvent) -> same, onEvent({kind,data}) per chunk

import { Worker } from "node:worker_threads";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const workerPath = join(here, "agent-worker.mjs");

export function runAgent(prompt, env) {
  return runAgentStream(prompt, env, null);
}

export function runAgentStream(prompt, env, onEvent) {
  return new Promise((resolve, reject) => {
    const stdoutChunks = [];
    const stderrChunks = [];

    const worker = new Worker(workerPath);

    let settled = false;
    const settle = (value, err) => {
      if (settled) return;
      settled = true;
      worker.terminate().finally(() => (err ? reject(err) : resolve(value)));
    };

    worker.on("message", (msg) => {
      if (msg.kind === "text") {
        stdoutChunks.push(msg.data);
        onEvent?.(msg);
      } else if (msg.kind === "trace") {
        stderrChunks.push(msg.data);
        onEvent?.(msg);
      } else if (msg.kind === "done") {
        settle({
          exitCode: msg.exitCode ?? 0,
          stdout: stdoutChunks.join(""),
          stderr: stderrChunks.join(""),
        });
      }
    });

    worker.on("error", (err) => settle(undefined, err));
    worker.on("exit", (code) => {
      if (settled) return;
      settle({
        exitCode: code ?? 1,
        stdout: stdoutChunks.join(""),
        stderr:
          stderrChunks.join("") +
          `[host] worker exited with code ${code} before reporting done\n`,
      });
    });

    worker.postMessage({ prompt, env });
  });
}
