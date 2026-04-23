"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const EXAMPLES = [
  "what time is it, and compute 17 * 23",
  "read ./Cargo.toml and tell me the edition",
  "which is larger, 2^20 or 10^6, and by how much?",
];

type Status = "idle" | "streaming" | "done" | "error";

export default function Page() {
  const [prompt, setPrompt] = useState(EXAMPLES[0]);
  const [text, setText] = useState("");
  const [trace, setTrace] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [firstTokenMs, setFirstTokenMs] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const submit = useCallback(async () => {
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;

    setText("");
    setTrace("");
    setStatus("streaming");
    setElapsed(null);
    setFirstTokenMs(null);

    const t0 = performance.now();
    let sawFirstToken = false;

    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: ctl.signal,
      });
      if (!res.body) throw new Error("no response body");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        while (true) {
          const boundary = buffer.indexOf("\n\n");
          if (boundary < 0) break;
          const raw = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const ev = parseSse(raw);
          if (!ev) continue;

          if (ev.event === "text" && typeof ev.data === "string") {
            if (!sawFirstToken) {
              sawFirstToken = true;
              setFirstTokenMs(performance.now() - t0);
            }
            setText((prev) => prev + ev.data);
          } else if (ev.event === "trace" && typeof ev.data === "string") {
            setTrace((prev) => prev + ev.data);
          } else if (ev.event === "error") {
            setStatus("error");
            setText((prev) => prev + `\n\n**Error:** ${ev.data}`);
          } else if (ev.event === "done") {
            setStatus("done");
          }
        }
      }

      setElapsed(performance.now() - t0);
      setStatus((s) => (s === "error" ? "error" : "done"));
    } catch (e: unknown) {
      if ((e as Error)?.name === "AbortError") {
        setStatus("idle");
      } else {
        setStatus("error");
        setText((prev) => prev + `\n\n**Error:** ${String((e as Error)?.message ?? e)}`);
      }
    }
  }, [prompt]);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const busy = status === "streaming";

  return (
    <main
      style={{
        maxWidth: 820,
        margin: "3rem auto",
        padding: "0 1.25rem",
      }}
    >
      <Header />

      <div style={{ position: "relative" }}>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          rows={4}
          spellCheck={false}
          placeholder="Ask the agent something…"
          disabled={busy}
          style={ta}
        />
        <span style={hintChip}>⌘/Ctrl + ↵</span>
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button onClick={busy ? cancel : submit} disabled={!prompt.trim() && !busy} style={primaryBtn(busy)}>
          {busy ? (
            <>
              <Spinner /> streaming… (click to cancel)
            </>
          ) : (
            "run agent"
          )}
        </button>
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            onClick={() => setPrompt(ex)}
            disabled={busy}
            style={chipBtn}
            title={ex}
          >
            {ex.length > 42 ? ex.slice(0, 42) + "…" : ex}
          </button>
        ))}
      </div>

      <Metrics status={status} elapsed={elapsed} firstTokenMs={firstTokenMs} />

      {(text || status === "streaming") && (
        <section style={output}>
          <MarkdownBlock text={text || "…"} />
          {status === "streaming" && <Caret />}
        </section>
      )}

      {trace && (
        <details style={{ marginTop: 12 }}>
          <summary style={summary}>trace (tool calls + token usage)</summary>
          <pre style={tracePre}>{trace}</pre>
        </details>
      )}
    </main>
  );
}

function Header() {
  return (
    <header style={{ marginBottom: 24 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Badge>WASI 0.2</Badge>
        <Badge tone="muted">Rust</Badge>
        <Badge tone="muted">jco</Badge>
        <Badge tone="muted">Next.js</Badge>
      </div>
      <h1 style={{ margin: "12px 0 4px 0", fontSize: 28, fontWeight: 600 }}>
        wasm-blank-agent
      </h1>
      <p style={{ margin: 0, color: "#8a9099", fontSize: 14, lineHeight: 1.5 }}>
        Rust agent compiled to a WASI 0.2 component, transpiled by jco, running in
        this Next.js Node process. Each request instantiates a fresh WASM
        component and drives a <em>streaming</em> tool-use loop against the
        Anthropic Messages API — tokens arrive as they're produced.
      </p>
    </header>
  );
}

function Metrics({
  status,
  elapsed,
  firstTokenMs,
}: {
  status: Status;
  elapsed: number | null;
  firstTokenMs: number | null;
}) {
  if (status === "idle") return null;
  return (
    <div
      style={{
        marginTop: 14,
        display: "flex",
        gap: 14,
        fontSize: 12,
        color: "#8a9099",
      }}
    >
      {firstTokenMs != null && (
        <span>
          <b style={{ color: "#c7cdd3" }}>{firstTokenMs.toFixed(0)} ms</b> to first token
        </span>
      )}
      {elapsed != null && (
        <span>
          <b style={{ color: "#c7cdd3" }}>{elapsed.toFixed(0)} ms</b> total
        </span>
      )}
      {status === "streaming" && <span>streaming…</span>}
      {status === "done" && <span style={{ color: "#4ea070" }}>● done</span>}
      {status === "error" && <span style={{ color: "#ff9a9a" }}>● error</span>}
    </div>
  );
}

function MarkdownBlock({ text }: { text: string }) {
  const components = useMemo(
    () => ({
      code({ className, children, ...props }: any) {
        const inline = !className?.includes("language-");
        return inline ? (
          <code
            style={{
              background: "#1e2228",
              padding: "1px 6px",
              borderRadius: 4,
              fontSize: "0.92em",
            }}
            {...props}
          >
            {children}
          </code>
        ) : (
          <pre
            style={{
              background: "#0f1115",
              border: "1px solid #2a2f36",
              borderRadius: 6,
              padding: 12,
              overflowX: "auto",
            }}
          >
            <code {...props}>{children}</code>
          </pre>
        );
      },
      a({ children, ...props }: any) {
        return (
          <a
            {...props}
            style={{ color: "#6fa8ff" }}
            target="_blank"
            rel="noreferrer"
          >
            {children}
          </a>
        );
      },
    }),
    []
  );
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {text}
    </ReactMarkdown>
  );
}

function Caret() {
  return (
    <span
      aria-hidden
      style={{
        display: "inline-block",
        width: 8,
        height: 16,
        marginLeft: 2,
        background: "#c7cdd3",
        verticalAlign: "text-bottom",
        animation: "blink 1s steps(2) infinite",
      }}
    />
  );
}

function Spinner() {
  return (
    <span
      aria-hidden
      style={{
        display: "inline-block",
        width: 12,
        height: 12,
        border: "2px solid rgba(255,255,255,0.4)",
        borderTopColor: "white",
        borderRadius: "50%",
        animation: "spin 0.8s linear infinite",
        marginRight: 6,
        verticalAlign: "middle",
      }}
    />
  );
}

function Badge({ children, tone = "accent" }: { children: React.ReactNode; tone?: "accent" | "muted" }) {
  const bg = tone === "accent" ? "#1b2a44" : "#1b1e23";
  const fg = tone === "accent" ? "#8fbaff" : "#8a9099";
  return (
    <span
      style={{
        fontSize: 11,
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        padding: "3px 8px",
        borderRadius: 999,
        background: bg,
        color: fg,
        letterSpacing: 0.5,
      }}
    >
      {children}
    </span>
  );
}

function parseSse(raw: string): { event: string; data: unknown } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const line of raw.split("\n")) {
    if (line.startsWith("event: ")) event = line.slice(7).trim();
    else if (line.startsWith("data: ")) dataLines.push(line.slice(6));
  }
  if (dataLines.length === 0) return null;
  const joined = dataLines.join("\n");
  try {
    return { event, data: JSON.parse(joined) };
  } catch {
    return { event, data: joined };
  }
}

const ta: React.CSSProperties = {
  width: "100%",
  padding: 14,
  background: "#15181c",
  color: "#e6e8eb",
  border: "1px solid #2a2f36",
  borderRadius: 8,
  fontSize: 14,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
  boxSizing: "border-box",
  resize: "vertical",
  outline: "none",
  lineHeight: 1.5,
};

const hintChip: React.CSSProperties = {
  position: "absolute",
  right: 10,
  bottom: 10,
  fontSize: 10,
  color: "#5d646d",
  background: "#0f1115",
  padding: "2px 6px",
  borderRadius: 4,
  border: "1px solid #2a2f36",
  pointerEvents: "none",
};

const primaryBtn = (busy: boolean): React.CSSProperties => ({
  padding: "9px 18px",
  background: busy ? "#8a3a3a" : "#4c9aff",
  color: "white",
  border: 0,
  borderRadius: 8,
  cursor: "pointer",
  fontSize: 14,
  fontWeight: 500,
  display: "inline-flex",
  alignItems: "center",
});

const chipBtn: React.CSSProperties = {
  padding: "8px 12px",
  background: "transparent",
  color: "#8a9099",
  border: "1px solid #2a2f36",
  borderRadius: 999,
  cursor: "pointer",
  fontSize: 12,
  maxWidth: 340,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const output: React.CSSProperties = {
  marginTop: 14,
  background: "#15181c",
  border: "1px solid #2a2f36",
  borderRadius: 8,
  padding: "14px 18px",
  fontSize: 14,
  lineHeight: 1.6,
  color: "#e6e8eb",
};

const summary: React.CSSProperties = {
  cursor: "pointer",
  color: "#8a9099",
  fontSize: 12,
  userSelect: "none",
};

const tracePre: React.CSSProperties = {
  background: "#0f1115",
  border: "1px solid #2a2f36",
  borderRadius: 6,
  padding: 12,
  marginTop: 6,
  fontSize: 12,
  color: "#8a9099",
  whiteSpace: "pre-wrap",
  maxHeight: 260,
  overflow: "auto",
};
