"use client";

import type { ComponentType, CSSProperties, ReactNode } from "react";
import { Icon } from "@/components/icons";
import { objectAttrs } from "@/components/ui/spectra-targets";
import type { LibraryCard } from "./agent-library-entry";
import { agentLook } from "./page/agent-look";

/*
 * An agent on the Agents shelf: a sheet in its own ink, with its glyph, its
 * name in the reading face and the one line of what it does, and whether it is
 * ready. Pressing it opens its page; a ready one can go straight into chat.
 */

/** What is on the sheet: its glyph, its name and what it does, then `children` for how it stands. */
export const AgentFace = ({ glyph: Glyph, name, line, children }: { glyph: ComponentType<{ className?: string; strokeWidth?: number }>; name: string; line: string; children: ReactNode }) => (
  <>
    <span className="as-band" aria-hidden>
      <Glyph className="as-glyph" strokeWidth={1.6} />
    </span>
    <span className="as-name">{name}</span>
    <span className="as-line">{line}</span>
    <span className="as-meta">{children}</span>
  </>
);

/** Whether it can be used yet. */
export const AgentState = ({ ready }: { ready: boolean }) => (
  <span className="as-state" data-ready={ready ? "" : undefined}>
    <i aria-hidden />
    {ready ? "Ready" : "Still building"}
  </span>
);

export function AgentShelfCard({ card, onOpen, onUse }: { card: LibraryCard; onOpen: () => void; onUse?: () => void }) {
  const look = agentLook(card.id);
  const ready = Boolean(card.releaseNumber);
  const shared = card.section === "shared";
  return (
    <li {...objectAttrs("agent", card.id)} className="as-card" style={{ "--ap-ink": look.ink, "--ap-fill": look.fill } as CSSProperties}>
      <button type="button" className="as-card-open" onClick={onOpen} aria-label={`Open ${card.title || "Untitled agent"}`}>
        <AgentFace glyph={look.Glyph} name={card.title || "Untitled agent"} line={card.summary || (ready ? "" : "Still learning its job.")}>
          <AgentState ready={ready} />
          {shared ? <span className="as-owner">Shared by {card.owner.name}</span> : null}
        </AgentFace>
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
