import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Reuse the repo-root .env (the same file `just` loads for the CLI build)
// so you don't have to duplicate the key into web/.env.local.
const here = dirname(fileURLToPath(import.meta.url));
const rootEnv = resolve(here, "..", ".env");
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The transpiled WASI component + preview2-shim use Node built-ins and a
  // sibling .wasm file. Keep them unbundled so Next.js loads them as plain ESM.
  serverExternalPackages: ["@bytecodealliance/preview2-shim"],
};

export default nextConfig;
