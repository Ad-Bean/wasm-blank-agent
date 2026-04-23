export const metadata = { title: "wasm-blank-agent" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style>{`
          @keyframes blink { 0%,50% { opacity: 1 } 50.01%,100% { opacity: 0 } }
          @keyframes spin  { to { transform: rotate(360deg) } }
          textarea:focus { border-color: #4c9aff !important; }
          button:hover:not(:disabled) { filter: brightness(1.1); }
          button:disabled { opacity: 0.5; cursor: not-allowed; }
        `}</style>
      </head>
      <body style={{
        margin: 0,
        fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
        background: "#0b0d10",
        color: "#e6e8eb",
        minHeight: "100vh",
      }}>
        {children}
      </body>
    </html>
  );
}
