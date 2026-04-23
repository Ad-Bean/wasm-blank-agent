// Runs one agent invocation per worker instance. The whole point is that the
// WASI shim's blocking_read blocks *this* worker thread — the Next.js main
// thread is free to flush bytes over HTTP as they arrive via postMessage.

import { parentPort } from "node:worker_threads";
import { WASIShim } from "@bytecodealliance/preview2-shim/instantiation";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const agentDir = join(here, "agent");

parentPort.once("message", async ({ prompt, env }) => {
  const shim = new WASIShim({
    sandbox: { env, args: ["agent", prompt] },
  });

  process.stdout.write = (b) => {
    parentPort.postMessage({ kind: "text", data: toStr(b) });
    return true;
  };
  process.stderr.write = (b) => {
    parentPort.postMessage({ kind: "trace", data: toStr(b) });
    return true;
  };

  let exitCode = 0;
  const origExit = process.exit.bind(process);
  process.exit = (code) => {
    exitCode = code ?? 0;
    throw new AgentExit(exitCode);
  };

  try {
    const agentUrl = pathToFileURL(join(agentDir, "agent.js")).href;
    const { instantiate } = await import(
      /* webpackIgnore: true */ /* turbopackIgnore: true */ agentUrl
    );
    const component = await instantiate(getCoreModule, shim.getImportObject());
    await component.run.run();
  } catch (e) {
    if (!(e instanceof AgentExit)) {
      parentPort.postMessage({
        kind: "trace",
        data: `[host] wasm trap: ${e?.message ?? e}\n`,
      });
      exitCode = 2;
    }
  } finally {
    process.exit = origExit;
  }

  parentPort.postMessage({ kind: "done", exitCode });
});

async function getCoreModule(name) {
  return WebAssembly.compile(await readFile(join(agentDir, name)));
}

function toStr(x) {
  return typeof x === "string" ? x : Buffer.from(x.buffer ?? x).toString("utf8");
}

class AgentExit extends Error {
  constructor(code) {
    super(`agent exit ${code}`);
    this.code = code;
  }
}
