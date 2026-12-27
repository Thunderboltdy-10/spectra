"use client";

import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { editorIn } from "../../kit/doc-hand";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled, Window } from "../../spectra/window";
import { fromEditor, placeIn, placeRect, toEditor, type Place } from "../desktop/sync";
import { YOU } from "../how-it-works/how-world";
import { LAB_REPORT } from "../how-it-works/how-works";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { F, G, type FluentGlyph } from "./glyphs";

/*
 * One page open in Notion and in Spectra. What is written or ticked in either
 * is in the other in the same frame. Both are there to be worked in.
 */

const TITLE = "River field trip";
const PLAN = "We measure how fast the river moves at three places.";
const BUS = " The bus leaves at 8:30 from the main gate.";
const BRING: [string, boolean][] = [["Waterproof coat", true], ["Tape measure", false], ["Stopwatch", false], ["Spare socks", false]];
const LUNCH = " and a packed lunch";

const item = ([words, done]: [string, boolean]) =>
  `<li data-checked="${done}" data-type="taskItem"><label><input type="checkbox"${done ? ' checked="checked"' : ""}><span></span></label><div><p>${words}</p></div></li>`;
const page = (plan: string, bring: [string, boolean][]) =>
  `<h1>${TITLE}</h1><p>${plan}</p><h2>What to bring</h2><ul data-type="taskList">${bring.map(item).join("")}</ul><h2>What to write down</h2><p>The width, the depth and the time a cork takes to float ten metres.</p>`;
const FIRST = page(PLAN, BRING);
const LAST = page(PLAN + BUS, [BRING[0]!, ["Tape measure", true], BRING[2]!, [`Spare socks${LUNCH}`, false]]);
const START = { ...LAB_REPORT, _id: "connect-notion", title: TITLE, content: { blocks: [{ id: "n-title", type: "heading", text: TITLE, attrs: { level: 1 } }, { id: "n-plan", type: "paragraph", text: PLAN }] } } as SpectraArtifact;

type Side = "notion" | "spectra";

/** Where the caret is in Spectra's page: its line, and the letters of that line before it. */
function placeOf(editor: Editor): Place {
  const { $head } = editor.state.selection;
  const line = $head.index(0);
  let start = 0;
  for (let index = 0; index < line; index += 1) start += editor.state.doc.child(index).nodeSize;
  return { line, at: editor.state.doc.textBetween(start, $head.pos, "").length };
}

export function Notion() {
  return (
    <section className="hw-scene cn-notion" data-lay="middle" {...tone("#8a8f98", "#9176e8")} aria-labelledby="cn-notion">
      <div className="hw-copy">
        <Thought id="cn-notion" text="Your Notion pages, in both.">A Notion page opens as a document in Spectra. Write in either one.</Thought>
      </div>
      <Both />
    </section>
  );
}

function Both() {
  const stageRef = useRef<HTMLDivElement>(null);
  const notionRef = useRef<HTMLDivElement>(null);
  const spectraRef = useRef<HTMLDivElement>(null);
  const { lay, face } = useWritten("cn-notion");
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const editor = useRef<Editor | null>(null);
  const copying = useRef(false);
  const resting = useRef(0);
  const [ready, setReady] = useState(false);

  const pageOf = useCallback((side: Side) => (side === "notion" ? notionRef.current : editor.current?.view.dom ?? null), []);
  /** Shows where it is being written, on the side it is written and on the side it appears. */
  const point = useCallback((side: Side, place: Place | null) => {
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    for (const each of ["notion", "spectra"] as const) {
      const caret = stageRef.current?.querySelector<HTMLElement>(`.cn-caret[data-side="${each}"]`);
      if (!caret) continue;
      const at = place && placeRect(pageOf(each), place);
      if (!at) {
        delete caret.dataset.on;
        continue;
      }
      caret.style.transform = `translate(${at.left - stage.left}px, ${at.top - stage.top}px)`;
      caret.style.height = `${at.height}px`;
      caret.dataset.on = each === side ? "here" : "there";
    }
    window.clearTimeout(resting.current);
    if (place) resting.current = window.setTimeout(() => point(side, null), 1000);
  }, [pageOf]);

  /** Notion's page has changed, so Spectra's does. */
  const toSpectra = useCallback(() => {
    if (!notionRef.current || !editor.current || editor.current.isDestroyed || copying.current) return;
    copying.current = true;
    toEditor(editor.current, notionRef.current);
    copying.current = false;
  }, []);
  const put = useCallback((html: string) => {
    if (notionRef.current) notionRef.current.innerHTML = html;
    toSpectra();
  }, [toSpectra]);

  useEffect(() => {
    if (stageRef.current) shine("cn-notion", { el: stageRef.current, at: [0.5, 0.5], rx: 760, ry: 400, strength: 0.34, hues: [4.6, 5.8], flow: 0.4, ease: 1200 });
    lay(START);
    const look = window.setInterval(() => {
      const now = editorIn(spectraRef.current);
      if (!now) return;
      window.clearInterval(look);
      editor.current = now;
      toSpectra();
      now.on("transaction", ({ transaction }) => {
        if (!transaction.docChanged || copying.current || !notionRef.current) return;
        copying.current = true;
        fromEditor(now, notionRef.current);
        copying.current = false;
        point("spectra", placeOf(now));
      });
      setReady(true);
    }, 60);
    return () => {
      window.clearInterval(look);
      window.clearTimeout(resting.current);
    };
  }, [lay, point, toSpectra]);

  const light = (el?: Element | null) => el && flash({ el, rx: 190, ry: 60, strength: 0.65, hues: [4.6, 5.6], hold: 600 });
  const tick = useCallback((line: Element | null | undefined) => {
    if (!line) return;
    const done = line.getAttribute("data-checked") !== "true";
    line.setAttribute("data-checked", String(done));
    line.querySelector("input")?.toggleAttribute("checked", done);
    toSpectra();
  }, [toSpectra]);
  const lineOf = (side: Side, words: string) => [...(pageOf(side)?.querySelectorAll("li") ?? [])].find((line) => line.textContent?.includes(words));

  const press = async (side: Side, words: string, beat: Beat) => {
    const box = lineOf(side, words)?.querySelector("label");
    if (!box || theirs.now() || beat.signal.aborted) return;
    const you = hand(YOU, beat.signal);
    await you.show(box, [0.5, 0.6]);
    await you.press();
    tick(lineOf("notion", words));
    light(lineOf(side === "notion" ? "spectra" : "notion", words));
    void you.hide().then(() => you.remove());
  };
  const type = async (side: Side, find: () => Element | null | undefined, more: string, { wait, signal }: Beat) => {
    const line = [...(notionRef.current?.children ?? [])].findIndex((each) => each.contains(find() ?? null));
    for (const letter of more) {
      const node = find();
      if (!node || signal.aborted || theirs.now()) return;
      node.textContent += letter;
      toSpectra();
      point(side, { line, at: notionRef.current!.children[line]!.textContent!.length });
      await wait(26);
    }
  };

  useLoop(stageRef, {
    threshold: 0.35,
    open: async ({ still, wait }) => {
      for (let tries = 0; tries < 100 && !editor.current; tries += 1) await wait(60);
      if (still) put(LAST);
    },
    round: async (beat) => {
      const { wait } = beat;
      if ((await theirs.done(beat)) || beat.round) put(FIRST);
      await wait(700);
      await type("notion", () => notionRef.current?.querySelector("h1 + p"), BUS, beat);
      await wait(700);
      await press("spectra", "Tape measure", beat);
      await wait(900);
      await type("spectra", () => notionRef.current?.querySelector("li:last-child p"), LUNCH, beat);
      await wait(700);
      await press("notion", "Stopwatch", beat);
      await wait(2800);
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-pair cn-notion-stage" {...theirs.on}>
      <div className="cn-pair-app">
        <Scaled width={760} height={620} shortest={420} least={0.6}>
          <NotionApp
            pageRef={notionRef}
            onType={() => {
              toSpectra();
              if (notionRef.current) point("notion", placeIn(notionRef.current));
            }}
            onTick={tick}
          />
        </Scaled>
      </div>
      <div ref={spectraRef} className="cn-notion-spectra" data-ready={ready || undefined}>
        <Window at="library" width={660} height={620} shortest={420} label="Spectra">{face}</Window>
      </div>
      <span className="cn-caret" data-side="notion" aria-hidden />
      <span className="cn-caret" data-side="spectra" aria-hidden />
      {layer}
    </div>
  );
}

const Sheet = () => (
  <svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d="M4.500 1.800h4.700l3.300 3.300v7.600a1.500 1.500 0 0 1-1.500 1.500H4.500A1.500 1.500 0 0 1 3 12.700V3.300a1.500 1.500 0 0 1 1.500-1.500zM5.500 7.500h5M5.500 10h5" /></svg>
);
const PLACES: [FluentGlyph, string][] = [["search", "Search"], ["home", "Home"], ["bell", "Inbox"]];
const PAGES = [TITLE, "Reading list", "Film club ideas", "Summer plans"];

const NotionApp = memo(function NotionApp({ pageRef, onType, onTick }: { pageRef: RefObject<HTMLDivElement | null>; onType: () => void; onTick: (line: Element | null) => void }) {
  const press = (event: MouseEvent) => {
    const box = (event.target as HTMLElement).closest("label");
    if (!box) return;
    event.preventDefault();
    onTick(box.closest("li"));
  };
  return (
    <div className="cn-nt">
      <aside aria-hidden>
        <p><i>Y</i><b>Your Notion</b><F of="down" size={12} /><G of="edit" size={18} /></p>
        {PLACES.map(([of, words]) => <span key={words}><F of={of} size={18} />{words}</span>)}
        <small>Private</small>
        {PAGES.map((name, index) => <span key={name} data-on={index ? undefined : ""}><Sheet />{name}</span>)}
        <small />
        <span><F of="settings" size={18} />Settings</span>
        <span><G of="bin" size={18} />Trash</span>
      </aside>
      <main>
        <header aria-hidden><Sheet /><b>{TITLE}</b><small>Edited just now</small><span>Share</span><G of="star" size={18} /><F of="more" size={20} /></header>
        <div className="cn-nt-page">
          <div ref={pageRef} contentEditable suppressContentEditableWarning spellCheck={false} role="textbox" aria-multiline aria-label={`${TITLE}, in Notion`} onInput={onType} onClick={press} dangerouslySetInnerHTML={FIRST_HTML} />
        </div>
      </main>
    </div>
  );
});
const FIRST_HTML = { __html: FIRST };
