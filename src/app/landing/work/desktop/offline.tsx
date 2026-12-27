"use client";

import { useCallback, useRef, useState } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Glyph } from "./glyphs";
import { WordIcon } from "./marks";
import { Paper, readPaper, type Block } from "./paper";

/*
 * One page written in two places while there is no internet: by you in Word,
 * and by a friend in Spectra. When it is back, the two become one page that
 * has what both wrote.
 */

const START: Block[] = [
  { id: "o-title", type: "heading", text: "Yeast lab: conclusion", attrs: { level: 1 } },
  { id: "o-a", type: "paragraph", text: "Yeast respires faster when it is warmer, up to about 35 °C." },
  { id: "o-b", type: "paragraph", text: "After that its enzymes start to lose their shape." },
];
const YOURS = " At that point it made 17.5 cm³ of gas in ten minutes.";
const LEOS = " At 55 °C there was almost no gas at all.";
type Who = "you" | "leo";
/** What a page is read back as has plain spaces; a figure and its unit stay on one line. */
const tied = (blocks: Block[]) => blocks.map((block) => ({ ...block, text: block.text.replace(/(\d) (°C|cm³)/g, "$1\u00a0$2") }));

export function Offline() {
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const yourRef = useRef<HTMLDivElement>(null);
  const leoRef = useRef<HTMLDivElement>(null);
  const theirs = useTheirs();
  const [online, setOnline] = useState(true);
  const [page, setPage] = useState<{ blocks: Block[]; by: Record<string, { from: number; who: Who }[]>; turn: number }>({ blocks: START, by: {}, turn: 0 });
  const [one, setOne] = useState(true);
  const was = useRef(START);
  const running = useRef<AbortController | null>(null);
  const busy = useRef(false);

  /** They lose each other: the page is now two, each going its own way. */
  const lose = useCallback(() => {
    setOnline(false);
    setOne(false);
  }, []);

  /** Back online: each part is taken from whoever changed it, and from both when both did. */
  const join = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const yours = tied(readPaper(yourRef.current, was.current));
    const leos = tied(readPaper(leoRef.current, was.current));
    const by: Record<string, { from: number; who: Who }[]> = {};
    const blocks = [...new Set([...was.current, ...yours, ...leos].map(({ id }) => id))].flatMap((id): Block[] => {
      const old = was.current.find((each) => each.id === id);
      const mine = yours.find((each) => each.id === id);
      const his = leos.find((each) => each.id === id);
      const changedBy = (each?: Block) => each && each.text !== old?.text;
      const from = (each: Block) => (old && each.text.startsWith(old.text) ? old.text.length : 0);
      if (changedBy(mine) && changedBy(his)) {
        by[id] = [{ from: from(mine!), who: "you" }];
        by[`${id}-leo`] = [{ from: from(his!), who: "leo" }];
        return [mine!, { ...his!, id: `${id}-leo` }];
      }
      const next = changedBy(mine) ? mine : changedBy(his) ? his : old && mine && his ? old : undefined;
      if (next && next !== old) by[id] = [{ from: from(next), who: next === mine ? "you" : "leo" }];
      return next ? [next] : [];
    });
    setOnline(true);
    await new Promise((done) => setTimeout(done, 520));
    setOne(true);
    await new Promise((done) => setTimeout(done, 620));
    was.current = blocks;
    setPage((last) => ({ blocks, by, turn: last.turn + 1 }));
    if (roomRef.current) flash({ el: roomRef.current, rx: 520, ry: 280, strength: 0.6, hues: [2.8, 5.2], hold: 700 });
    busy.current = false;
  }, []);

  const type = async (page: HTMLElement | null, id: string, words: string, wait: (ms: number) => Promise<void>, over: () => boolean) => {
    const line = page?.querySelector(`[data-block="${id}"]`);
    if (!line) return;
    const typed = document.createElement("span");
    typed.className = "dk-typed";
    line.append(typed);
    for (const letter of words) {
      if (over()) return;
      typed.textContent += letter;
      await wait(32);
    }
  };

  useLoop(sceneRef, {
    threshold: 0.4,
    open: async ({ wait }) => wait(1300),
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const back = await theirs.done(beat);
      if (signal.aborted) return;
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted;
      if (round || back) {
        was.current = START;
        setOnline(true);
        setOne(true);
        setPage((last) => ({ blocks: START, by: {}, turn: last.turn + 1 }));
        await wait(1100);
      }
      if (over()) return;
      lose();
      await wait(1300);
      await Promise.all([type(yourRef.current, "o-a", YOURS, wait, over), wait(500).then(() => type(leoRef.current, "o-b", LEOS, wait, over))]);
      await wait(1300);
      if (over()) return;
      await join();
      await wait(5600);
    },
  });

  const paper = (ref: typeof yourRef, who: Who) => (
    <div className="dk-half" data-who={who} data-look={who === "you" ? "word" : "spectra"}>
      <span className="dk-half-name">{who === "you" ? <><WordIcon size={22} />You, in Word</> : <><SpectraMark size={20} />Leo, in Spectra</>}</span>
      <Paper key={`${who}-${page.turn}`} blocks={page.blocks} pageRef={ref} onType={() => undefined} label={who === "you" ? "Your page, in Word" : "Leo's page, in Spectra"} />
    </div>
  );
  const joined = one && Object.keys(page.by).length > 0;
  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#48b08c", "#8f77e6")} aria-labelledby="dk-offline">
      <Thought id="dk-offline" text="No internet? Keep writing.">
        What you change is kept on your computer and sent when you are back. If a friend changed the page too, you get what both of you wrote.
      </Thought>
      <div
        className="hw-stage dk-apart"
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) running.current?.abort();
        }}
        onKeyDownCapture={(event) => {
          theirs.on.onKeyDownCapture(event);
          if (event.nativeEvent.isTrusted) running.current?.abort();
        }}
      >
        <button type="button" role="switch" aria-checked={online} className="dk-wifi" onClick={() => (online ? lose() : void join())}>
          <Glyph of={online ? "wifi" : "noWifi"} size={24} />
          <span>Wi-Fi</span>
          <i />
        </button>
        <div ref={roomRef} className="dk-halves" data-one={one || undefined}>
          {paper(yourRef, "you")}
          {paper(leoRef, "leo")}
          <div className="dk-whole" data-open={joined || undefined} aria-hidden={!joined}>
            <span className="dk-half-name"><WordIcon size={22} /><SpectraMark size={20} />The same page in both</span>
            <div key={page.turn} className="dk-paper">
              {page.blocks.map((block) => {
                const mark = page.by[block.id]?.[0];
                const Tag = block.type === "heading" ? "h3" : "p";
                return <Tag key={block.id}>{mark ? <>{block.text.slice(0, mark.from)}<span className="dk-from" data-who={mark.who}>{block.text.slice(mark.from)}</span></> : block.text}</Tag>;
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
