"use client";

import { useState, type CSSProperties } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PROVIDER_NAME, type CloudConnection } from "../connectors/cloud-links";
import { PROVIDER_GLYPH, hueOf } from "./model";
import { GlyphTile } from "./parts";

/*
 * /dev/events (03, "Developing and testing"): one "Send a test event" per
 * connection. The local events Worker signs it as the provider would, gathers
 * it and sends Convex one batch, so the whole pipeline runs without a tunnel.
 */

type Said = { ok: boolean; said: string; at: number };

export function EventsLab() {
  const connections = useQuery(api.cloudConnections.mine, {}) as CloudConnection[] | undefined;
  const [said, setSaid] = useState<Record<string, Said>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notion, setNotion] = useState({ workspaceId: "", pageId: "" });

  const send = async (id: string, body: Record<string, string>) => {
    setBusy(id);
    try {
      const response = await fetch("/api/dev/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const answer = (await response.json()) as { ok: boolean; said: string };
      setSaid((current) => ({ ...current, [id]: { ...answer, at: Date.now() } }));
    } catch {
      setSaid((current) => ({ ...current, [id]: { ok: false, said: "The app didn't answer.", at: Date.now() } }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-12">
      <header>
        <h1 className="text-title font-semibold text-[var(--text-primary)]">Events lab</h1>
        <p className="mt-1 text-ui text-[var(--text-secondary)]">
          Each button sends a signed test ping through the events Worker on port 8787. It gathers for 5 seconds, then Convex gets one batch.
        </p>
      </header>
      {connections === undefined ? null : !connections.length ? (
        <p className="text-ui text-[var(--text-tertiary)]">Connect an account on Connections first.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {connections.map((connection) => {
            const result = said[connection._id];
            return (
              <li key={connection._id} className="flex flex-col gap-2 rounded-card p-3 shadow-card">
                <div className="flex items-center gap-3">
                  <GlyphTile glyph={PROVIDER_GLYPH[connection.provider]} tint={hueOf(connection.colour, "var(--accent)")} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-ui font-semibold text-[var(--text-primary)]">{connection.nickname}</span>
                    <span className="block text-caption text-[var(--text-tertiary)]">{PROVIDER_NAME[connection.provider]}</span>
                  </span>
                  <Button
                    variant="secondary"
                    disabled={busy === connection._id || (connection.provider === "notion" && (!notion.workspaceId || !notion.pageId))}
                    onClick={() =>
                      void send(connection._id, connection.provider === "notion" ? { provider: "notion", ...notion } : { provider: connection.provider, connectionId: connection._id })
                    }
                  >
                    Send a test event
                  </Button>
                </div>
                {connection.provider === "notion" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Input placeholder="Workspace id" value={notion.workspaceId} onChange={(event) => setNotion({ ...notion, workspaceId: event.target.value })} />
                    <Input placeholder="Page id" value={notion.pageId} onChange={(event) => setNotion({ ...notion, pageId: event.target.value })} />
                  </div>
                ) : null}
                {result ? (
                  <p
                    key={result.at}
                    className="text-caption"
                    style={{ color: result.ok ? "var(--success)" : "var(--danger)", animation: "cx-rise 260ms var(--ease-standard) both" } as CSSProperties}
                  >
                    {result.ok ? "Sent. Convex gets it in about 5 seconds." : result.said}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
