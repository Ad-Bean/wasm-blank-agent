import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const { prompt } = await req.json().catch(() => ({ prompt: "" }));
  if (!prompt || typeof prompt !== "string") {
    return sseError("missing prompt", 400);
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return sseError("ANTHROPIC_API_KEY not set on the server", 500);
  }

  // Load run-agent.mjs from its real on-disk location. process.cwd() is the
  // Next.js project root; resolving from there keeps `import.meta.url` inside
  // run-agent.mjs pointing at web/lib/ so it can find agent-worker.mjs + the
  // jco output alongside it. Turbopack otherwise copies the file into .next/
  // and the relative resolutions break.
  const { pathToFileURL } = await import("node:url");
  const { join } = await import("node:path");
  const runAgentUrl = pathToFileURL(
    join(process.cwd(), "lib", "run-agent.mjs")
  ).href;
  const mod = await import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ runAgentUrl
  );

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (kind: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(
            `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`
          )
        );
      };
      try {
        const { exitCode } = await mod.runAgentStream(
          prompt,
          {
            ANTHROPIC_API_KEY: apiKey,
            ...(process.env.AGENT_MODEL
              ? { AGENT_MODEL: process.env.AGENT_MODEL }
              : {}),
          },
          (ev: { kind: string; data: string }) => send(ev.kind, ev.data)
        );
        send("done", { exitCode });
      } catch (e: unknown) {
        const err = e as { message?: string };
        send("error", err?.message ?? String(e));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

function sseError(message: string, status: number) {
  const body = `event: error\ndata: ${JSON.stringify(message)}\n\nevent: done\ndata: ${JSON.stringify({ exitCode: status })}\n\n`;
  return new Response(body, {
    status,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}
