"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { pageForPath } from "../app-map";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useSpectraPreferences } from "../settings/preference-store";
import { desktopCapable, finishItems, newForYouDue, reach, type FinishItem, type NewForYouCard } from "./first-run";
import { useFirstRunStatus } from "./first-run-mount";
import { useGuideStore } from "./page-guide";
import { showMeAfter } from "./show-me";

/*
 * Home's first-run cards (08): Finish setup, with a ring that fills as items
 * are done, and New for you, once per ability gained, its glyph drawing
 * itself in. Both are true to what the person has (convex/firstRun.ts), not
 * to what they clicked.
 */

function useDesktopCapable() {
  const [capable, setCapable] = useState(false);
  useEffect(() => setCapable(desktopCapable(navigator.userAgent)), []);
  return capable;
}

/** Goes to an item's place, and has Spectra's cursor do its first step there. */
function useGo() {
  const router = useSpectraRouter();
  return (href: string, show?: string) => {
    if (show) showMeAfter(href.split("?")[0]!.split("#")[0]!, show);
    router.push(href);
  };
}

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

/** Finish setup on Home: only what applies, gone once all of it is done. As a strip it is one line, the next step first. */
export function FinishSetupCard({ strip = false }: { strip?: boolean }) {
  const { preferences, hydrated, accountReady, update } = useSpectraPreferences();
  const integrations = preferences.integrations;
  const status = useFirstRunStatus();
  const capable = useDesktopCapable();
  const go = useGo();
  const [open, setOpen] = useState(false);
  const items = useMemo(() => finishItems({ status, reached: integrations.reached, desktopCapable: capable }), [capable, integrations.reached, status]);
  if (!hydrated || !accountReady || status === undefined) return null;
  const done = items.filter((item) => item.done).length;
  if (done === items.length) return null;
  const desktop = items.find((item) => item.id === "desktop" && !item.done);

  if (integrations.finishSetup === "hidden") {
    // Hidden, only the desktop step stays, as one quiet line: several abilities depend on it.
    if (!desktop) return null;
    return (
      <button type="button" className="finish-quiet" onClick={() => go(desktop.href, desktop.show)}>
        <Icon name="devices" size={15} />
        Install Spectra for desktop to sync folders and open Office files
        <Icon name="arrowRight" size={13} />
      </button>
    );
  }

  if (strip) {
    const next = items.find((item) => !item.done)!;
    return (
      <section className="finish-strip" aria-labelledby="finish-setup-title">
        <div className="finish-strip-row">
          <FinishRing done={done} total={items.length} size={26} />
          <h2 id="finish-setup-title">Finish setup</h2>
          <span className="finish-strip-count">
            {done} of {items.length}
          </span>
          <button type="button" className="finish-strip-next" onClick={() => go(next.href, next.show)}>
            {next.title}
            <Icon name="arrowRight" size={13} />
          </button>
          <span className="min-w-0 flex-1" />
          <button type="button" className="finish-hide" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? "Fewer" : `All ${items.length} steps`}
          </button>
          <button type="button" className="finish-hide" onClick={() => update("integrations", { finishSetup: "hidden" })}>
            Hide
          </button>
        </div>
        {open ? (
          <ol className="finish-items finish-strip-items">
            {items.map((item) => (
              <FinishRow key={item.id} item={item} onGo={() => go(item.href, item.show)} />
            ))}
          </ol>
        ) : null}
      </section>
    );
  }

  return (
    <section className="finish-card" aria-labelledby="finish-setup-title">
      <header className="finish-card-head">
        <FinishRing done={done} total={items.length} />
        <div className="min-w-0 flex-1">
          <h2 id="finish-setup-title">Finish setup</h2>
          <p>Each one shows you where it lives.</p>
        </div>
        <button type="button" className="finish-hide" onClick={() => update("integrations", { finishSetup: "hidden" })}>
          Hide
        </button>
      </header>
      <ol className="finish-items">
        {items.map((item) => (
          <FinishRow key={item.id} item={item} onGo={() => go(item.href, item.show)} />
        ))}
      </ol>
    </section>
  );
}

function FinishRow({ item, onGo }: { item: FinishItem; onGo: () => void }) {
  return (
    <li className="finish-item" data-done={item.done || undefined}>
      <button type="button" onClick={onGo} disabled={item.done} aria-label={item.done ? `${item.title}, done` : item.title}>
        <span className="finish-item-mark" aria-hidden>
          <Icon name={item.glyph} size={15} className="finish-item-glyph" />
          <Icon name="check" size={14} className="finish-item-check" />
        </span>
        <span className="finish-item-title">{item.title}</span>
        {item.done ? null : <Icon name="arrowRight" size={13} className="finish-item-go" />}
      </button>
    </li>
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
  const go = useGo();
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
              go(entry.href);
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
                    go(entry.href);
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
