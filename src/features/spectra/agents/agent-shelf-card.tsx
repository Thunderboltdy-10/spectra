"use client";

import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import type { LibraryCard } from "./agent-library-entry";
import { agentLook } from "./page/agent-look";

/*
 * An agent on the Agents shelf: a sheet in its own ink, with its glyph, its
 * name in the reading face and the one line of what it does, and whether it is
 * ready. Pressing it opens its page; a ready one can go straight into chat.
 */

export function AgentShelfCard({ card, onOpen, onUse }: { card: LibraryCard; onOpen: () => void; onUse?: () => void }) {
  const look = agentLook(card.id);
  const Glyph = look.Glyph;
  const ready = Boolean(card.releaseNumber);
  const shared = card.section === "shared";
  return (
    <li className="as-card" style={{ "--ap-ink": look.ink, "--ap-fill": look.fill } as CSSProperties}>
      <button type="button" className="as-card-open" onClick={onOpen} aria-label={`Open ${card.title || "Untitled agent"}`}>
        <span className="as-band" aria-hidden>
          <Glyph className="as-glyph" strokeWidth={1.6} />
        </span>
        <span className="as-name">{card.title || "Untitled agent"}</span>
        <span className="as-line">{card.summary || (ready ? "" : "Still learning its job.")}</span>
        <span className="as-meta">
          <span className="as-state" data-ready={ready ? "" : undefined}>
            <i aria-hidden />
            {ready ? "Ready" : "Still building"}
          </span>
          {shared ? <span className="as-owner">Shared by {card.owner.name}</span> : null}
        </span>
      </button>
      <span className="as-actions">
        <button type="button" className="as-action" onClick={onOpen}>
          {ready || shared ? "Try it" : "Continue"}
        </button>
        {ready && onUse ? (
          <button type="button" className="as-action" data-primary="" onClick={onUse}>
            <Icon name="conversations" size={13} />
            Use in chat
          </button>
        ) : null}
      </span>
    </li>
  );
}

export function MakeAgentCard({ busy, onMake }: { busy: boolean; onMake: () => void }) {
  return (
    <li className="as-card as-make">
      <button type="button" className="as-make-button" disabled={busy} onClick={onMake}>
        <Icon name={busy ? "syncing" : "add"} size={20} animate={busy} />
        <span className="as-make-title">{busy ? "Making it" : "Make an agent"}</span>
        <span className="as-make-line">Answer a few questions about the job</span>
      </button>
    </li>
  );
}
