"use client";

import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { GlyphTile } from "@/features/spectra/connections/parts";
import { editorIn } from "../../kit/doc-hand";
import { shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { fromEditor, placeOf, placeRect, toEditor, type Place } from "../desktop/sync";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { Notion as NotionWindow } from "../outside/notion";
import { PAGES } from "./own";
import { Scene } from "./pieces";
import { landing } from "./travel";

/*
 * The same page in Notion and in Spectra, one over the other, line for line.
 * The edge between them goes across: a page is Notion's on one side of it and
 * Spectra's on the other, and each time it has gone over, the two have
 * changed sides. What is written on either is written on both. The edge is
 * there to be moved, by the mark on it.
 */

const ICONS = ["📚", "🌊", "🎬", "🗓️", "🛟"];
const LIST = PAGES.map(({ _id, title }, index) => ({ id: _id, name: title, icon: ICONS[index]! }));
/** What is added to each, at the end of its last line. */
const MORE = [" No cheating.", " Bring Leo.", " Leo has it.", " Leo is in goal.", " Bring cake."];
/** The ones it goes through by itself. */
const TURNS = [0, 1, 3];
const LEAN = 34;
const HALF = 50;

type Block = { type: string; text: string };
const safe = (words: string) => words.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const htmlOf = (index: number) => {
  const blocks = (PAGES[index]!.content as unknown as { blocks: Block[] }).blocks;
  return blocks
    .map(({ type, text }, at) => {
      if (type === "heading") return `<h1>${safe(text)}</h1>`;
      if (type !== "list") return `<p>${safe(text)}</p>`;
      const item = `<li><p>${safe(text)}</p></li>`;
      return `${blocks[at - 1]?.type === "list" ? "" : "<ul>"}${item}${blocks[at + 1]?.type === "list" ? "" : "</ul>"}`;
    })
    .join("");
};
const slow = (part: number) => (part < 0.5 ? 4 * part ** 3 : 1 - (-2 * part + 2) ** 3 / 2);

/** The page itself, to be typed on. What it says after `html` is the page's own. */
const NotionPage = memo(function NotionPage({ html, pageRef, onType }: { html: string; pageRef: RefObject<HTMLDivElement | null>; onType: () => void }) {
  return <div ref={pageRef} className="nx-words" contentEditable suppressContentEditableWarning spellCheck={false} role="textbox" aria-multiline aria-label="The page in Notion" onInput={onType} dangerouslySetInnerHTML={{ __html: html }} />;
});

export function Notion() {
  const stageRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const spectraRef = useRef<HTMLDivElement>(null);
  const { lay, face } = useWritten("cn-notion");
  const theirs = useTheirs();
  const editor = useRef<Editor | null>(null);
  const copying = useRef(false);
  const cut = useRef(0);
  const [at, setAt] = useState(0);
  const now = useRef(0);
  /** Which of the two is on the left of the edge. */
  const [left, setLeft] = useState<"notion" | "spectra">("spectra");
  const held = useRef(false);

  const move = useCallback((to: number) => {
    cut.current = to;
    const stage = stageRef.current;
    stage?.style.setProperty("--cut", `${to}%`);
    stage?.toggleAttribute("data-over", to < 1 || to > 99);
    stage?.querySelector("[role='slider']")?.setAttribute("aria-valuenow", String(Math.round(Math.min(100, Math.max(0, to)))));
  }, []);

  /** Notion's page has its lines where Spectra's has them, so the edge goes through the same words. */
  const align = useCallback(() => {
    const page = pageRef.current;
    const other = editor.current?.view.dom;
    const main = page?.parentElement;
    if (!page || !other || !main) return;
    const room = main.getBoundingClientRect();
    const rows = (of: HTMLElement) => [...of.children].flatMap((each) => (each.tagName === "UL" ? [...each.children] : [each])) as HTMLElement[];
    const wordsOf = (row: HTMLElement) => {
      const range = document.createRange();
      range.selectNodeContents(row);
      return range.getClientRects()[0] ?? row.getBoundingClientRect();
    };
    const [mine, its] = [rows(page), rows(other)];
    for (const row of mine) row.style.translate = "";
    // The same width and size of letter, so a line that goes over goes over in both.
    const line = its[1]?.tagName === "P" ? its[1] : null;
    if (line) {
      const box = line.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(line).fontSize) * (box.width / (line.offsetWidth || box.width));
      page.style.fontSize = `${Math.min(16, size * 1.02)}px`;
      page.style.right = "auto";
      page.style.width = `${box.width}px`;
      page.style.setProperty("--title", `${Math.min(38, size * 2.4)}px`);
      mine.forEach((row, index) => {
        if (row.tagName === "LI" && its[index]) row.style.width = `${its[index].getBoundingClientRect().width}px`;
      });
    }
    const spots = its.map(wordsOf);
    const own = mine.map(wordsOf);
    mine.forEach((row, index) => {
      const spot = spots[index];
      const from = own[index]!;
      if (spot) row.style.translate = `${spot.left - from.left}px ${spot.top + spot.height / 2 - from.top - from.height / 2}px`;
    });
    const icon = main.querySelector<HTMLElement>(".nx-icon");
    if (icon && spots[0]) {
      icon.style.left = `${spots[0].left - room.left}px`;
      icon.style.top = `${Math.max(46, spots[0].top - room.top - 76)}px`;
    }
  }, []);

  const toSpectra = useCallback(() => {
    if (!editor.current || editor.current.isDestroyed || !pageRef.current || copying.current) return;
    copying.current = true;
    toEditor(editor.current, pageRef.current);
    copying.current = false;
    align();
  }, [align]);

  const open = useCallback((index: number) => {
    now.current = index;
    setAt(index);
    if (pageRef.current) pageRef.current.innerHTML = htmlOf(index);
    lay({ ...PAGES[index]! }, true);
    toSpectra();
  }, [lay, toSpectra]);

  /** Where it is being written, on the side it is seen on. */
  const point = useCallback((place: Place | null) => {
    const caret = stageRef.current?.querySelector<HTMLElement>(".cn-caret");
    const stage = stageRef.current?.getBoundingClientRect();
    const spot = place && placeRect(pageRef.current, place);
    if (!caret || !stage) return;
    caret.toggleAttribute("data-on", Boolean(spot));
    if (spot) Object.assign(caret.style, { transform: `translate(${spot.left - stage.left}px, ${spot.top - stage.top}px)`, height: `${spot.height}px` });
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (stage) shine("cn-notion", { el: stage, at: [0.5, 0.5], rx: 760, ry: 380, strength: 0.4, hues: [0.6, 1.8], flow: 0.4, ease: 1200 });
    lay({ ...PAGES[0]! });
    const sized = new ResizeObserver(align);
    const look = window.setInterval(() => {
      const found = editorIn(spectraRef.current);
      if (!found || !pageRef.current) return;
      window.clearInterval(look);
      editor.current = found;
      toSpectra();
      // Its lines settle a moment after it is there.
      sized.observe(found.view.dom);
      found.on("transaction", ({ transaction }) => {
        if (!transaction.docChanged || copying.current || !pageRef.current) return;
        copying.current = true;
        fromEditor(found, pageRef.current);
        copying.current = false;
        align();
        point(placeOf(found));
      });
      requestAnimationFrame(align);
    }, 60);
    if (stage) sized.observe(stage);
    void document.fonts.ready.then(align);
    return () => {
      window.clearInterval(look);
      sized.disconnect();
    };
  }, [align, lay, point, toSpectra]);

  useLoop(stageRef, {
    threshold: 0.3,
    open: async ({ still, wait, signal }) => {
      if (still) return move(HALF);
      await landing("notion");
      // Notion's page is seen until there is a page in Spectra for the edge to uncover.
      for (let tries = 0; tries < 80 && !signal.aborted && !editor.current; tries += 1) await wait(100);
    },
    round: async (beat: Beat) => {
      const { wait, signal, round } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      const over = () => signal.aborted || held.current || theirs.now();
      const go = (to: number, ms: number) =>
        new Promise<void>((done) => {
          const from = cut.current;
          const start = performance.now();
          const step = (time: number) => {
            if (over()) return done();
            const part = Math.min(1, Math.max(0, time - start) / ms);
            move(from + (to - from) * slow(part));
            if (part < 1) requestAnimationFrame(step);
            else done();
          };
          requestAnimationFrame(step);
        });
      const write = async () => {
        const last = pageRef.current?.lastElementChild;
        const words = last?.querySelector("li:last-child p") ?? last;
        const line = pageRef.current ? pageRef.current.children.length - 1 : 0;
        for (const letter of MORE[now.current]!) {
          if (over() || !words?.isConnected) break;
          words.append(letter);
          words.normalize();
          toSpectra();
          point({ line, at: last?.textContent?.length ?? 0 });
          await wait(24);
        }
        await wait(500);
        point(null);
      };
      const side = round % 2 ? "notion" : "spectra";
      held.current = false;
      if (round) {
        open(TURNS[round % TURNS.length]!);
        await wait(700);
        if (over()) return;
      }
      setLeft(side);
      move(-4);
      await wait(round ? 60 : 500);
      await go(HALF, 1150);
      await wait(260);
      if (over()) return;
      await write();
      await go(66, 620);
      await go(34, 900);
      await wait(300);
      await go(104, 1250);
      await wait(900);
    },
  });

  const drag = (event: PointerEvent<HTMLElement>) => {
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage || !(event.buttons & 1)) return;
    held.current = true;
    move(Math.min(98, Math.max(2, ((event.clientX - stage.left) / stage.width) * 100)));
  };
  const nudge = (event: KeyboardEvent) => {
    const by = event.key === "ArrowLeft" ? -4 : event.key === "ArrowRight" ? 4 : 0;
    if (!by) return;
    event.preventDefault();
    held.current = true;
    move(Math.min(98, Math.max(2, cut.current + by)));
  };

  return (
    <Scene id="notion" tone={tone("#f0a04b", "#e6789a")} words={<Thought id="cn-notion" text="Your Notion pages, in Spectra.">Each page is a document you can open and write in. Both stay the same.</Thought>}>
      <div ref={stageRef} className="hw-stage cn-both" data-of="notion" data-over="" data-left={left} style={{ "--cn-tint": "var(--hue-orange)", "--lean": `${LEAN}px` } as CSSProperties} {...theirs.on}>
        <div ref={spectraRef} className="cn-side" data-side="spectra">
          <Window at="library" width={1180} height={620} shortest={520} label="The page in Spectra">{face}</Window>
        </div>
        <div className="cn-side" data-side="notion">
          <NotionWindow pages={LIST} at={LIST[at]!.id} onPick={(id) => open(LIST.findIndex((each) => each.id === id))}>
            <NotionPage html={htmlOf(0)} pageRef={pageRef} onType={toSpectra} />
          </NotionWindow>
        </div>
        <i className="cn-caret" aria-hidden />
        <div className="cn-split" aria-hidden />
        <div className="cn-grip" data-hub role="slider" tabIndex={0} aria-label="Notion on one side, Spectra on the other" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); drag(event); }} onPointerMove={drag} onKeyDown={nudge}>
          <GlyphTile glyph="notion" tint="var(--hue-orange)" size={66} />
        </div>
      </div>
    </Scene>
  );
}
