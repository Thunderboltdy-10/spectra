"use client";

import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { create } from "zustand";
import { Icon, type IconName } from "@/components/icons";
import { isEditableTarget, OPEN_SHORTCUTS_EVENT, SHORTCUTS } from "@/components/keyboard-shortcuts";
import { ConnectionMini, SyncPicture } from "@/components/ui/kit-diagrams";
import { LAYER_CLASS } from "@/components/ui/layers";
import { spectraTargetSelector } from "@/components/ui/spectra-targets";
import { cn } from "@/lib/utils";
import { useBridgeAvailability } from "../bridge/availability";
import { useLayoutProfile } from "../shell/layout-profile";
import { appPage, pageForPath } from "../app-map";
import { TIPS } from "../app-map/guide";
import type { PageManifest } from "../app-map/types";
import { visibleBox } from "../collaboration/ai-touch";
import { spectraBus } from "../events";
import { useSpectraPreferences } from "../settings/preference-store";
import { HINT_SETTLE_MS, hintDue } from "./first-run";
import { Kinds } from "./kinds";
import { readCommandWords, showMe, showMeLabel, shownLabel, takePendingShowMe } from "./show-me";

/*
 * Every page explains itself (docs/workspace/08-first-run.md): the intro the
 * first time a page opens, the ? beside its title and its help panel, and the
 * open hints on a few key buttons. All of it reads the page's App Map entry
 * (app-map/guide.ts), so a page has its help the day it ships.
 */

type GuideState = {
  /** The page whose intro is on screen: hints wait for it. */
  intro: string | null;
  help: boolean;
  /** The shell's route, set by HelpMount: a page header outside the shell has no help to offer. */
  pathname: string | null;
  setPathname: (pathname: string | null) => void;
  setIntro: (page: string | null) => void;
  setHelp: (open: boolean | ((open: boolean) => boolean)) => void;
};

export const useGuideStore = create<GuideState>((set) => ({
  intro: null,
  help: false,
  pathname: null,
  setPathname: (pathname) => set({ pathname }),
  setIntro: (intro) => set({ intro }),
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
 * Whether the guide may speak yet: the person's preferences are loaded. Setup
 * covers the page while it is on screen, so an intro waits underneath it and
 * a hint waits for it to close (it is a dialog).
 */
function useGuideReady() {
  const { preferences, hydrated, accountReady, update } = useSpectraPreferences();
  return { ready: hydrated && accountReady, integrations: preferences.integrations, update };
}

/* ---------------------------------------------------------------- picture */

/** An intro's picture: a kit diagram, or the page's glyph drawing itself in. */
export function GuidePicture({ picture, size = 56 }: { picture: string; size?: number }) {
  if (picture === "sync") return <SyncPicture size={size * 1.9} className="guide-picture guide-picture--wide" />;
  if (picture === "connections") return <ConnectionMini size={size * 1.15} className="guide-picture" />;
  return (
    <span className="guide-picture guide-glyph" style={{ "--guide-size": `${size}px` } as CSSProperties} aria-hidden>
      <Icon name={picture as IconName} size={Math.round(size * 0.72)} />
    </span>
  );
}

/* ------------------------------------------------------------------ intro */

/**
 * The intro strip under a page's title, the first time the page opens: its
 * picture, at most two lines, Show me, and Got it. Dismissed, it never returns.
 */
export function PageIntro({ pageId }: { pageId?: string }) {
  // Only inside the shell, where HelpMount has said which page this is.
  const pathname = useGuideStore((state) => state.pathname);
  const page = !pathname ? undefined : pageId ? appPage(pageId) : guidedPage(pathname);
  if (!page?.intro) return null;
  return <PageIntroCard key={page.id} page={page} />;
}

function PageIntroCard({ page }: { page: PageManifest }) {
  const { ready, integrations, update } = useGuideReady();
  const setIntro = useGuideStore((state) => state.setIntro);
  const [leaving, setLeaving] = useState(false);
  const intro = page.intro;
  const id = page.id;
  const seen = intro?.key ?? id;
  // Connecting this computer is no use once it is connected, and can't be done from inside another app.
  const { ownWindow } = useLayoutProfile();
  const settled = useBridgeAvailability() === "ready" || !ownWindow;
  const due = Boolean(ready && intro && !(settled && intro.show?.includes("devices.pair")) && !integrations.introsSeen.includes(seen));

  useEffect(() => {
    if (!due || !id) return;
    setIntro(id);
    return () => {
      if (useGuideStore.getState().intro === id) setIntro(null);
    };
  }, [due, id, setIntro]);

  const dismiss = () => {
    setLeaving(true);
    window.setTimeout(() => {
      update("integrations", { introsSeen: [...new Set([...integrations.introsSeen, seen])].slice(-64) });
      setIntro(null);
    }, 220);
  };

  if (!due || !intro) return null;
  return (
    <section className="guide-intro" data-kinds={intro.kinds} data-leaving={leaving || undefined} aria-label={`About ${page.title}`}>
      {intro.kinds ? null : <GuidePicture picture={intro.picture} />}
      <div className="guide-intro-body">
        {intro.lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {intro.kinds ? <Kinds /> : null}
        {intro.show?.length ? (
          <div className="guide-intro-chips">
            {intro.show.map((command) => (
              <ShowMeChip key={command} command={command} />
            ))}
          </div>
        ) : null}
      </div>
      <button type="button" className="guide-intro-done" onClick={dismiss}>
        Got it
      </button>
    </section>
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
        {page.sections?.length ? (
          <section className="guide-panel-block">
            <h3>On this page</h3>
            <ul className="guide-sections">
              {page.sections
                .filter((section) => !section.reveal || section.reveal.kind !== "panel")
                .map((section) => {
                  const here = doable.filter((action) => action.section === section.id);
                  return (
                    <li key={section.id}>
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

/* ------------------------------------------------------------------ hints */

/** Something else is open: a menu, a dialog, a sheet. A hint never talks over it. */
function somethingOpen() {
  return Boolean(document.querySelector(".spectra-setup, [role='dialog'][data-state='open'], [role='alertdialog'], [role='menu'][data-state='open'], [data-radix-popper-content-wrapper]"));
}

function visibleTarget(command: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(spectraTargetSelector(command))) if (visibleBox(element)) return element;
  return null;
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

/** A tip whose thing is on screen now. */
function tipDue(done: readonly string[]): Shown | null {
  for (const tip of TIPS) {
    if (done.includes(tip.id) || tipsShown.has(tip.id)) continue;
    for (const element of document.querySelectorAll<HTMLElement>(tip.at)) if (visibleBox(element)) return { id: tip.id, text: tip.text, element };
  }
  return null;
}

/**
 * One open hint at a time (08, "Hints on key buttons" and "Tips"): after the
 * page has settled, never over an intro, a menu or a dialog, and gone for good
 * once its button is used or Got it is pressed. Until then it comes back.
 */
function HintLayer() {
  const pathname = usePathname();
  const page = pathname ? pageForPath(pathname) : undefined;
  const { ready, integrations, update } = useGuideReady();
  const intro = useGuideStore((state) => state.intro);
  const help = useGuideStore((state) => state.help);
  const [shown, setShown] = useState<Shown | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const hintId = useId();
  // One button's hint per visit: once one has been shown here, the next waits for another visit.
  const spent = useRef(false);

  const due = ready && page ? hintDue(page.hints, integrations.hintsDone) : null;

  const finish = (id: string) => {
    setShown(null);
    if (integrations.hintsDone.includes(id)) return;
    update("integrations", { hintsDone: [...integrations.hintsDone, id].slice(-32) });
  };
  // The open hint's listeners always close it with what is saved now.
  const finishing = useEffectEvent(finish);
  const next = useEffectEvent((): Shown | null => {
    const tip = tipDue(integrations.hintsDone);
    if (tip) return tip;
    const element = due && !spent.current ? visibleTarget(due.command) : null;
    return element && due ? { id: due.command, text: due.text, element } : null;
  });

  // A new page is a new visit.
  useEffect(() => {
    spent.current = false;
    setShown(null);
  }, [pathname]);

  // Wait for stillness, then open the due hint on its button.
  useEffect(() => {
    if (!ready || shown || intro || help) return;
    let timer = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (somethingOpen()) return arm();
        // Nothing due waits for the next press: whatever opens, opens with one.
        const found = next();
        if (!found) return;
        if (found.id.startsWith("tip.")) tipsShown.add(found.id);
        else spent.current = true;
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
  }, [due, help, intro, ready, shown]);

  // While open: follow the button, describe it, and close when it is used or Escape is pressed.
  useLayoutEffect(() => {
    if (!shown) return;
    const { element, id } = shown;
    const control = element.matches("button, a, [role='button']") ? element : element.querySelector<HTMLElement>("button, a, [role='button']") ?? element;
    const before = control.getAttribute("aria-describedby");
    control.setAttribute("aria-describedby", [before, hintId].filter(Boolean).join(" "));
    let frame = 0;
    const follow = () => {
      if (!element.isConnected || !visibleBox(element)) {
        setShown(null);
        return;
      }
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

  // Another layer opening puts the hint away for this visit (not for good).
  useEffect(() => {
    if (shown && (intro || help)) setShown(null);
  }, [help, intro, shown]);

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

/** The help panel, the `?` key and the hint layer, once in the shell. */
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
  // A Finish setup item that brought the person here plays its Show me once the page has drawn.
  useEffect(() => {
    if (!pathname) return;
    const command = takePendingShowMe(pathname);
    if (!command) return;
    const timer = window.setTimeout(() => void showMe(command), 900);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  // Another page, another help: the panel follows the person.
  useEffect(() => {
    if (!page) setHelp(false);
  }, [page, setHelp]);

  return (
    <>
      {open && page ? <HelpPanel key={page.id} page={page} onClose={() => setHelp(false)} /> : null}
      <HintLayer />
    </>
  );
}
