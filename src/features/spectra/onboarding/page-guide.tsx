"use client";

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { create } from "zustand";
import { Icon, type IconName } from "@/components/icons";
import { isEditableTarget, OPEN_SHORTCUTS_EVENT, SHORTCUTS } from "@/components/keyboard-shortcuts";
import { ConnectionMini, SyncPicture } from "@/components/ui/kit-diagrams";
import { LAYER_CLASS } from "@/components/ui/layers";
import { cn } from "@/lib/utils";
import { appPage, pageForPath } from "../app-map";
import { TIPS } from "../app-map/guide";
import type { PageManifest } from "../app-map/types";
import { visibleBox } from "../collaboration/ai-touch";
import { spectraBus } from "../events";
import { clearHighlight, highlight } from "../highlight/highlight";
import { useSpectraPreferences } from "../settings/preference-store";
import { HINT_SETTLE_MS } from "./first-run";
import { Kinds } from "./kinds";
import { readCommandWords, showMe, showMeLabel, shownLabel } from "./show-me";

/*
 * Every page explains itself (docs/workspace/08-first-run.md): the ? beside
 * its title and its help panel, which can show the person round the page, and
 * the tips. All of it reads the page's App Map entry (app-map/guide.ts), so a
 * page has its help the day it ships. The first way round the app is Setup's.
 */

type GuideState = {
  help: boolean;
  /** The shell's route, set by HelpMount: a page header outside the shell has no help to offer. */
  pathname: string | null;
  setPathname: (pathname: string | null) => void;
  setHelp: (open: boolean | ((open: boolean) => boolean)) => void;
};

export const useGuideStore = create<GuideState>((set) => ({
  help: false,
  pathname: null,
  setPathname: (pathname) => set({ pathname }),
  setHelp: (open) => set((state) => ({ help: typeof open === "function" ? open(state.help) : open })),
}));

/** The page the person is on, or its parent when the page itself has nothing to say. */
function guidedPage(pathname: string | null): PageManifest | undefined {
  if (!pathname) return undefined;
  const page = pageForPath(pathname);
  if (!page || page.audience === "public") return undefined;
  if (page.intro || page.help?.length) return page;
  return page.parent ? appPage(page.parent) ?? page : page;
}

/**
 * Whether the guide may speak yet: the person's preferences are loaded. A tip
 * waits for Setup to be over.
 */
function useGuideReady() {
  const { preferences, hydrated, accountReady, update } = useSpectraPreferences();
  return { ready: hydrated && accountReady, integrations: preferences.integrations, update };
}

/* ---------------------------------------------------------------- picture */

/** A page's picture: a kit diagram, or the page's glyph drawing itself in. */
function GuidePicture({ picture, size = 56 }: { picture: string; size?: number }) {
  if (picture === "sync") return <SyncPicture size={size * 1.9} className="guide-picture guide-picture--wide" />;
  if (picture === "connections") return <ConnectionMini size={size * 1.15} className="guide-picture" />;
  return (
    <span className="guide-picture guide-glyph" style={{ "--guide-size": `${size}px` } as CSSProperties} aria-hidden>
      <Icon name={picture as IconName} size={Math.round(size * 0.72)} />
    </span>
  );
}

/** A Show me button: Spectra's cursor does the command on the page. `onPress` steps aside first. */
function ShowMeChip({ command, onPress }: { command: string; onPress?: (command: string) => void }) {
  // The catalog's words first; the page's own once it has drawn the control.
  const [label, setLabel] = useState(() => showMeLabel(command));
  useEffect(() => {
    let current = true;
    const read = () => {
      if (current) setLabel(shownLabel(command) ?? showMeLabel(command));
    };
    void readCommandWords().then(read);
    read();
    const timer = window.setTimeout(read, 400);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [command]);
  return (
    <button type="button" className="guide-chip" onClick={() => (onPress ? onPress(command) : void showMe(command))}>
      <Icon name="pointer" size={13} />
      {label}
    </button>
  );
}

/* ------------------------------------------------------------- ? button */

/** The ? beside a page's title: opens the help panel for the page. */
export function HelpButton() {
  const pathname = useGuideStore((state) => state.pathname);
  const page = guidedPage(pathname);
  const open = useGuideStore((state) => state.help);
  const setHelp = useGuideStore((state) => state.setHelp);
  if (!page?.help?.length && !page?.intro) return null;
  return (
    <button
      type="button"
      className="guide-help-button"
      aria-label={`Help for ${page.title}`}
      aria-expanded={open}
      aria-keyshortcuts="?"
      title="Help (?)"
      onClick={() => setHelp((current) => !current)}
    >
      <Icon name="help" size={15} />
    </button>
  );
}

/* ------------------------------------------------------------ help panel */

const WHATS_NEW_DAYS = 14;
/** How long each part of the page is lit while being shown round: long enough to read its line. */
const AROUND_MS = 2_600;

function HelpPanel({ page, onClose }: { page: PageManifest; onClose: () => void }) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const [leaving, setLeaving] = useState(false);
  const close = useCallback(() => {
    setLeaving(true);
    window.setTimeout(onClose, 180);
  }, [onClose]);

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || somethingOpen()) return;
      // Help is on top: Escape puts it away before anything open under it.
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  // Show me acts on the page, so the panel steps out of its way first.
  const perform = (command: string) => {
    close();
    window.setTimeout(() => void showMe(command), 200);
  };
  const sections = (page.sections ?? []).filter((section) => !section.reveal || section.reveal.kind !== "panel");
  // Shown round the page: each part is lit in turn, with its line marked here. Any press on the page ends it.
  const [at, setAt] = useState<number | null>(null);
  const around = at === null ? null : (sections[at] ?? null);
  useEffect(() => {
    if (at === null) return;
    if (!around) return setAt(null);
    let current = true;
    let timer = 0;
    panelRef.current?.querySelector(`[data-section="${CSS.escape(around.id)}"]`)?.scrollIntoView({ block: "nearest" });
    void highlight(around.title, { waitMs: 600 }).then((found) => {
      // A part that isn't here now (nothing in it yet) is passed over.
      if (current) timer = window.setTimeout(() => setAt(at + 1), found ? AROUND_MS : 0);
    });
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [around, at]);
  useEffect(() => {
    if (at === null) return;
    const stop = (event: PointerEvent) => {
      if (panelRef.current?.contains(event.target as Node)) return;
      setAt(null);
      clearHighlight();
    };
    window.addEventListener("pointerdown", stop, true);
    return () => window.removeEventListener("pointerdown", stop, true);
  }, [at]);
  const doable = (page.actions ?? []).filter((action) => action.placement === "header" || action.placement === "section" || action.placement === "palette");
  const now = Date.now();
  const news = [page.changed, page.since].filter((change): change is NonNullable<typeof change> => Boolean(change?.at && now - Date.parse(change.at) < WHATS_NEW_DAYS * 86_400_000));
  const shortcuts = SHORTCUTS.filter((shortcut) => shortcut.context === "global").slice(0, 6);

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      className={cn("guide-panel", LAYER_CLASS.panel)}
      data-leaving={leaving || undefined}
      aria-labelledby={titleId}
    >
      <header className="guide-panel-head">
        {page.intro ? <GuidePicture picture={page.intro.picture} size={40} /> : null}
        <div className="min-w-0 flex-1">
          <h2 id={titleId}>{page.title}</h2>
          <p>{page.purpose}</p>
        </div>
        <button type="button" className="guide-panel-close" aria-label="Close help" title="Close (Esc)" onClick={close}>
          <Icon name="close" size={15} />
        </button>
      </header>

      <div className="guide-panel-scroll">
        {page.intro?.kinds ? (
          <section className="guide-panel-block">
            <h3>Folder, workspace or work?</h3>
            <Kinds />
          </section>
        ) : null}
        {sections.length ? (
          <section className="guide-panel-block">
            <h3>On this page</h3>
            {sections.length > 1 ? (
              <button type="button" className="guide-chip guide-around" onClick={() => { clearHighlight(); setAt(at === null ? 0 : null); }}>
                <Icon name="pointer" size={13} />
                {at === null ? "Show me around" : "Stop"}
              </button>
            ) : null}
            <ul className="guide-sections">
              {sections.map((section) => {
                  const here = doable.filter((action) => action.section === section.id);
                  return (
                    <li key={section.id} data-section={section.id} data-now={around?.id === section.id || undefined}>
                      <strong>{section.title}</strong>
                      <span>{section.purpose}</span>
                      {here.length ? (
                        <span className="guide-sections-do">
                          {here.map((action) => (
                            <ShowMeChip key={action.command} command={action.command} onPress={perform} />
                          ))}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
            </ul>
          </section>
        ) : null}

        {page.help?.length ? (
          <section className="guide-panel-block">
            <h3>Questions</h3>
            <div className="guide-faq">
              {page.help.map((entry) => (
                <details key={entry.question}>
                  <summary>
                    <span>{entry.question}</span>
                    <Icon name="chevronDown" size={13} />
                  </summary>
                  <p>{entry.answer}</p>
                  {entry.show?.length ? (
                    <span className="guide-sections-do">
                      {entry.show.map((command) => (
                        <button key={command} type="button" className="guide-chip" onClick={() => perform(command)}>
                          <Icon name="pointer" size={13} />
                          Show me
                        </button>
                      ))}
                    </span>
                  ) : null}
                </details>
              ))}
            </div>
          </section>
        ) : null}

        {news.length ? (
          <section className="guide-panel-block">
            <h3>New here</h3>
            {news.map((change) => (
              <p key={change.note} className="guide-news">
                {change.note}
              </p>
            ))}
          </section>
        ) : null}

        <section className="guide-panel-block">
          <h3>Keyboard</h3>
          <ul className="guide-keys">
            {shortcuts.map((shortcut) => (
              <li key={shortcut.description}>
                <span>{shortcut.description}</span>
                <kbd>{shortcut.keys.map((key) => (key === "Mod" ? "Ctrl" : key)).join(" ")}</kbd>
              </li>
            ))}
          </ul>
          <button type="button" className="guide-link" onClick={() => window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT))}>
            All shortcuts
          </button>
        </section>
      </div>

      <footer className="guide-panel-foot">
        <button
          type="button"
          className="guide-ask"
          onClick={() => {
            spectraBus.emit("island.compose", { text: `About the ${page.title} page: ` });
            close();
          }}
        >
          <Icon name="agent" size={16} />
          Ask Spectra about this page
        </button>
      </footer>
    </aside>
  );
}

/* ------------------------------------------------------------------- tips */

/** Something else is open: Setup, a menu, a dialog, a sheet. A tip never talks over it. */
function somethingOpen() {
  return Boolean(document.querySelector(".setup, [role='dialog'][data-state='open'], [role='alertdialog'], [role='menu'][data-state='open'], [data-radix-popper-content-wrapper]"));
}

type Place = { left: number; top: number; side: "below" | "above" | "right"; ring: { left: number; top: number; width: number; height: number } };

const HINT_WIDTH = 284;

function placeFor(element: HTMLElement): Place {
  const box = element.getBoundingClientRect();
  const ring = { left: box.left - 4, top: box.top - 4, width: box.width + 8, height: box.height + 8 };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Something in the rail opens to its right, over the page rather than the rail's own list.
  if (box.right < 320 && box.left < 120) return { side: "right", left: box.right + 12, top: Math.max(12, box.top + box.height / 2 - 30), ring };
  const left = Math.min(Math.max(12, box.left + box.width / 2 - HINT_WIDTH / 2), vw - HINT_WIDTH - 12);
  if (box.bottom + 110 < vh) return { side: "below", left, top: box.bottom + 12, ring };
  return { side: "above", left, top: box.top - 12, ring };
}

type Shown = { id: string; text: string; element: HTMLElement };
/** Tips shown since the app opened: each comes back another day, not on the next page. */
const tipsShown = new Set<string>();

/** Nothing lies over it: a tip never points at what is under the island or a notice. */
function uncovered(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return [box.left + 6, box.left + box.width / 2, box.right - 6].every((x) => {
    const top = document.elementFromPoint(x, box.top + box.height / 2);
    return !top || element.contains(top) || top.contains(element);
  });
}

/** A tip whose thing is on screen now. */
function tipDue(done: readonly string[]): Shown | null {
  for (const tip of TIPS) {
    if (done.includes(tip.id) || tipsShown.has(tip.id)) continue;
    for (const element of document.querySelectorAll<HTMLElement>(tip.at)) if (visibleBox(element) && uncovered(element)) return { id: tip.id, text: tip.text, element };
  }
  return null;
}

/**
 * One tip at a time (08, "Tips"): after the page has settled, never over a menu
 * or a dialog, and gone for good once its thing is used or Got it is pressed.
 * Until then it comes back another day.
 */
function TipLayer() {
  const pathname = usePathname();
  const { ready, integrations, update } = useGuideReady();
  const help = useGuideStore((state) => state.help);
  const [shown, setShown] = useState<Shown | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const hintId = useId();

  const finish = (id: string) => {
    setShown(null);
    if (integrations.hintsDone.includes(id)) return;
    update("integrations", { hintsDone: [...integrations.hintsDone, id].slice(-32) });
  };
  // The open hint's listeners always close it with what is saved now.
  const finishing = useEffectEvent(finish);
  const next = useEffectEvent(() => tipDue(integrations.hintsDone));

  // A new page is a new visit.
  useEffect(() => setShown(null), [pathname]);

  // Wait for stillness, then open the due tip on its thing.
  useEffect(() => {
    if (!ready || shown || help) return;
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (somethingOpen()) return arm();
        // Nothing due waits for the next press: whatever opens, opens with one.
        const found = next();
        if (!found) return;
        tipsShown.add(found.id);
        setShown(found);
      }, HINT_SETTLE_MS);
    };
    arm();
    const restless = ["pointerdown", "keydown", "wheel", "scroll", "resize"] as const;
    for (const event of restless) window.addEventListener(event, arm, { passive: true, capture: true });
    return () => {
      window.clearTimeout(timer);
      for (const event of restless) window.removeEventListener(event, arm, { capture: true });
    };
  }, [help, ready, shown]);

  // While open: follow the button, describe it, and close when it is used or Escape is pressed.
  useLayoutEffect(() => {
    if (!shown) return;
    const { element, id } = shown;
    const control = element.matches("button, a, [role='button']") ? element : element.querySelector<HTMLElement>("button, a, [role='button']") ?? element;
    const before = control.getAttribute("aria-describedby");
    control.setAttribute("aria-describedby", [before, hintId].filter(Boolean).join(" "));
    let frame = 0;
    let top = Number.NaN;
    const follow = () => {
      // Scrolled away, or under the island: it was seen where it could be, and leaves with its thing.
      const moved = element.getBoundingClientRect().top !== top;
      if (!element.isConnected || !visibleBox(element) || (moved && !uncovered(element))) {
        setShown(null);
        return;
      }
      top = element.getBoundingClientRect().top;
      setPlace(placeFor(element));
      frame = window.requestAnimationFrame(follow);
    };
    follow();
    const used = () => finishing(id);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      finishing(id);
    };
    element.addEventListener("pointerdown", used, { capture: true });
    element.addEventListener("click", used, { capture: true });
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.cancelAnimationFrame(frame);
      if (before) control.setAttribute("aria-describedby", before);
      else control.removeAttribute("aria-describedby");
      element.removeEventListener("pointerdown", used, { capture: true });
      element.removeEventListener("click", used, { capture: true });
      window.removeEventListener("keydown", onKey, true);
    };
  }, [hintId, shown]);

  // Another layer opening puts the tip away for this visit (not for good).
  useEffect(() => {
    if (shown && help) setShown(null);
  }, [help, shown]);

  if (!shown || !place) return null;
  return (
    <>
      <span aria-hidden className={cn("guide-hint-ring", LAYER_CLASS.toast)} style={{ left: place.ring.left, top: place.ring.top, width: place.ring.width, height: place.ring.height }} />
      <div
        id={hintId}
        role="note"
        className={cn("guide-hint", LAYER_CLASS.toast)}
        data-side={place.side}
        style={{ left: place.left, top: place.top, width: HINT_WIDTH }}
      >
        <span className="guide-hint-text">{shown.text}</span>
        <button type="button" className="guide-hint-done" onClick={() => finish(shown.id)}>
          Got it
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ mount */

/** The help panel, the `?` key and the tips, once in the shell. */
export function HelpMount() {
  const pathname = usePathname();
  const page = guidedPage(pathname);
  const open = useGuideStore((state) => state.help);
  const setHelp = useGuideStore((state) => state.setHelp);
  const setPathname = useGuideStore((state) => state.setPathname);

  useEffect(() => {
    setPathname(pathname);
    return () => setPathname(null);
  }, [pathname, setPathname]);
  useEffect(() => spectraBus.on("help.open", () => setHelp(true)), [setHelp]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      event.preventDefault();
      setHelp((current) => !current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setHelp]);
  // Another page, another help: the panel follows the person.
  useEffect(() => {
    if (!page) setHelp(false);
  }, [page, setHelp]);

  return (
    <>
      {open && page ? <HelpPanel key={page.id} page={page} onClose={() => setHelp(false)} /> : null}
      <TipLayer />
    </>
  );
}
