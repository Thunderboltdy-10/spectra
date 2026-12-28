"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { pageForPath } from "../app-map";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useSpectraPreferences } from "../settings/preference-store";
import { newForYouDue, reach, type NewForYouCard } from "./first-run";
import { useFirstRunStatus } from "./first-run-mount";
import { useGuideStore } from "./page-guide";

/*
 * New for you (08): a card once per ability gained after Setup, its glyph
 * drawing itself in. It is true to what the person has (convex/firstRun.ts),
 * not to what they clicked.
 */

/** The ring that fills as setup steps are done; School admin's Set up your school uses it too. */
export function FinishRing({ done, total, size = 40 }: { done: number; total: number; size?: number }) {
  // Too small to hold its count legibly, the ring shows only the fill.
  const counted = size >= 32;
  const r = 17;
  const length = 2 * Math.PI * r;
  return (
    <svg className="finish-ring" viewBox="0 0 40 40" width={size} height={size} role="img" aria-label={`${done} of ${total} done`}>
      <circle className="finish-ring-track" cx="20" cy="20" r={r} />
      <circle
        className="finish-ring-fill"
        cx="20"
        cy="20"
        r={r}
        style={{ strokeDasharray: length, strokeDashoffset: length * (1 - done / Math.max(1, total)) } as CSSProperties}
      />
      {counted ? (
        <text x="20" y="20" className="finish-ring-count" dominantBaseline="central" textAnchor="middle">
          {done}/{total}
        </text>
      ) : null}
    </svg>
  );
}

/**
 * New for you: a card per ability gained, shown once. `compact` is the
 * smaller one at the top of the page where the ability lives.
 */
export function NewForYou({ compact = false, strip = false }: { compact?: boolean; strip?: boolean }) {
  // Only inside the shell, where HelpMount has said which page this is.
  const pathname = useGuideStore((state) => state.pathname);
  return pathname ? <NewForYouCards compact={compact} strip={strip} pathname={pathname} /> : null;
}

function NewForYouCards({ compact, strip, pathname }: { compact: boolean; strip: boolean; pathname: string }) {
  const { preferences, hydrated, accountReady, update } = useSpectraPreferences();
  const status = useFirstRunStatus();
  const seen = preferences.integrations.newForYouSeen;
  const router = useSpectraRouter();
  const [leaving, setLeaving] = useState<string | null>(null);
  const here = compact ? pageForPath(pathname)?.id : null;
  const cards = useMemo(() => {
    const due = newForYouDue(status, seen);
    return compact ? due.filter((card) => card.page === here) : due;
  }, [compact, here, seen, status]);
  const ready = hydrated && accountReady && preferences.integrations.firstRunSince !== 0;

  // Counted once per ability when it first reaches the person.
  const gains = cards.map((card) => card.gain).join(",");
  useEffect(() => {
    if (!ready) return;
    for (const gain of gains ? gains.split(",") : []) reach(`new_for_you_${gain as NewForYouCard["gain"]}`);
  }, [gains, ready]);

  if (!ready || !cards.length) return null;
  const put = (card: NewForYouCard) => {
    setLeaving(card.gain);
    window.setTimeout(() => {
      update("integrations", { newForYouSeen: [...new Set([...seen, card.gain])].slice(-32) });
      setLeaving(null);
    }, 220);
  };
  if (strip) {
    // One at a time, one line: the next comes when this one is put away.
    const card = cards[0]!;
    return (
      <article className="nfy-strip" data-leaving={leaving === card.gain || undefined} aria-labelledby={`nfy-${card.gain}`}>
        <Icon name={card.glyph} size={16} className="nfy-strip-glyph" />
        <p className="nfy-strip-text">
          <span className="nfy-strip-kicker">New</span>
          <strong id={`nfy-${card.gain}`}>{card.title}</strong>
          <span className="nfy-strip-line">{card.line}</span>
        </p>
        {card.show.map((entry) => (
          <button
            key={entry.label}
            type="button"
            className="guide-chip"
            onClick={() => {
              put(card);
              router.push(entry.href);
            }}
          >
            {entry.label}
          </button>
        ))}
        {cards.length > 1 ? <span className="nfy-strip-more">{cards.length - 1} more</span> : null}
        <button type="button" className="nfy-strip-close" aria-label={`Put away ${card.title}`} onClick={() => put(card)}>
          <Icon name="close" size={14} />
        </button>
      </article>
    );
  }
  return (
    <div className={cn("new-for-you", compact && "new-for-you--compact")}>
      {cards.slice(0, compact ? 1 : 3).map((card, index) => (
        <article
          key={card.gain}
          className="nfy-card"
          data-leaving={leaving === card.gain || undefined}
          style={{ "--nfy-i": index } as CSSProperties}
          aria-labelledby={`nfy-${card.gain}`}
        >
          <span className="nfy-glyph" aria-hidden>
            <Icon name={card.glyph} size={compact ? 20 : 26} />
          </span>
          <div className="nfy-body">
            <p className="nfy-kicker">New for you</p>
            <h3 id={`nfy-${card.gain}`}>{card.title}</h3>
            <p className="nfy-line">{card.line}</p>
            <div className="nfy-actions">
              {card.show.map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  className="guide-chip"
                  onClick={() => {
                    put(card);
                    router.push(entry.href);
                  }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>
          <button type="button" className="nfy-close" aria-label={`Put away ${card.title}`} onClick={() => put(card)}>
            <Icon name="close" size={14} />
          </button>
        </article>
      ))}
    </div>
  );
}
