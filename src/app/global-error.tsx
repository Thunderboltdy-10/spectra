"use client";

import { useEffect } from "react";

// The fallback may render before the app's design tokens are available.
const paper = "var(--bg-primary, #f5f2ec)";
const ink = "var(--text-primary, #1d1b21)";
const secondaryInk = "var(--text-secondary, #58524b)";
const hairline = "var(--border-default, #cfcac0)";
const buttonText = "var(--bg-primary, #fbfaf7)";

/** The layout itself failed, so nothing of the app's styles or frame is here. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error("[GlobalError]", error.digest ?? "", error);
  }, [error]);
  const button = {
    font: "inherit",
    fontWeight: 600,
    color: "inherit",
    background: "transparent",
    border: `1px solid ${hairline}`,
    borderRadius: 10,
    padding: "8px 16px",
    cursor: "pointer",
  } as const;
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeContent: "center",
          justifyItems: "center",
          gap: 14,
          padding: 24,
          textAlign: "center",
          background: paper,
          color: ink,
          font: '15px/1.5 "Segoe UI Variable Text", "Segoe UI", -apple-system, system-ui, sans-serif',
        }}
      >
        <title>Spectra</title>
        <h1 style={{ fontSize: 20, margin: 0 }}>Something went wrong</h1>
        <p style={{ margin: 0, color: secondaryInk, maxWidth: 420 }}>Your work is saved. Reload Spectra, or go back to where you were.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
          <button type="button" style={{ ...button, background: ink, color: buttonText, borderColor: ink }} onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" style={button} onClick={() => window.history.back()}>
            Go back
          </button>
          <button type="button" style={button} onClick={() => retry()}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
