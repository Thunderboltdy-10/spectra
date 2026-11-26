"use client";

import { useState } from "react";
import { ChevronLeft, Loader2 } from "@/components/icons/glyph-icons";
import { sectionNoun, type EmbedShow, type EmbedShown } from "../../../../shared/embed-sections";
import type { SpectraArtifact } from "../data/api";
import { useWorkSections } from "./use-embed-content";
import { workCardStyle } from "./work-card";

/** One sheet with its stepper, sheets down the page, or one sheet picked out of them. */
function WayGlyph({ way }: { way: EmbedShow }) {
  const sheet = { fill: "var(--card-paper)", stroke: "currentColor", strokeWidth: 1.4 };
  if (way === "one")
    return (
      <svg viewBox="0 0 40 30" aria-hidden fill="none">
        <rect x="8" y="2" width="24" height="18" rx="3" {...sheet} />
        <path d="M13 25.5l-2-1.5 2-1.5M27 25.5l2-1.5-2-1.5" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
        <path d="M18 24h4" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" />
      </svg>
    );
  if (way === "all")
    return (
      <svg viewBox="0 0 40 30" aria-hidden fill="none">
        <rect x="9" y="1" width="22" height="8" rx="2.5" {...sheet} />
        <rect x="9" y="11" width="22" height="8" rx="2.5" {...sheet} />
        <rect x="9" y="21" width="22" height="8" rx="2.5" {...sheet} />
      </svg>
    );
  return (
    <svg viewBox="0 0 40 30" aria-hidden fill="none">
      <rect x="9" y="1" width="22" height="8" rx="2.5" {...sheet} opacity={0.35} />
      <rect x="9" y="11" width="22" height="8" rx="2.5" {...sheet} />
      <path d="M17 15l2.2 2 4-4" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
      <rect x="9" y="21" width="22" height="8" rx="2.5" {...sheet} opacity={0.35} />
    </svg>
  );
}

/** Before an artifact is embedded: one part at a time, all of them in order, or the ones this place needs. */
export function EmbedShowChooser({
  work,
  busy,
  onBack,
  onEmbed,
}: {
  work: SpectraArtifact;
  busy: boolean;
  onBack: () => void;
  onEmbed: (shown: EmbedShown) => void;
}) {
  const sections = useWorkSections(work);
  const [show, setShow] = useState<EmbedShow>("one");
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const many = sectionNoun(work.blueprintKey, true);
  const single = sections !== null && sections.length < 2;
  const ready = sections !== null && (show !== "section" || chosen.length > 0);
  const ways: Array<{ show: EmbedShow; label: string }> = [
    { show: "one", label: "One at a time" },
    { show: "all", label: "All in order" },
    { show: "section", label: `Choose ${many}` },
  ];
  return (
    <div className="embed-show" style={workCardStyle(work.blueprintKey)}>
      <div className="embed-show-head">
        <button type="button" onClick={onBack} aria-label="Back" title="Back">
          <ChevronLeft className="size-4" />
        </button>
        <span>{work.title || "Untitled"}</span>
      </div>
      {single ? (
        <p className="inline-reference-none">It has only one {sectionNoun(work.blueprintKey)}, so it shows whole.</p>
      ) : (
        <div className="embed-show-ways" role="radiogroup" aria-label="How it shows here">
          {ways.map((way) => (
            <button key={way.show} type="button" role="radio" aria-checked={show === way.show} onClick={() => setShow(way.show)}>
              <WayGlyph way={way.show} />
              {way.label}
            </button>
          ))}
        </div>
      )}
      {show === "section" && !single ? (
        <div className="embed-show-list" role="group" aria-label={`${many} to show`}>
          {sections === null ? (
            <p className="inline-reference-none">Reading its {many}…</p>
          ) : (
            sections.map((section) => (
              <label key={section.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(section.id)}
                  onChange={(event) =>
                    setChosen((current) => (event.target.checked ? [...current, section.id] : current.filter((id) => id !== section.id)))
                  }
                />
                <span>{section.name}</span>
              </label>
            ))
          )}
        </div>
      ) : null}
      <button
        type="button"
        className="embed-show-add"
        autoFocus
        disabled={busy || !ready}
        onClick={() =>
          onEmbed(
            show === "section"
              ? { show, sections: (sections ?? []).filter((section) => chosen.includes(section.id)).map((section) => section.id) }
              : { show: single ? "one" : show, sections: [] },
          )
        }
      >
        {busy ? <Loader2 className="inline size-3.5 animate-spin" /> : "Embed"}
      </button>
    </div>
  );
}
