"use client";

import { useRef, useState } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import { useHands } from "../../spectra/hands";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { LAB_REPORT } from "../how-it-works/how-works";
import { LEO, YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Chrome } from "../outside/chrome";
import { APPS, AppMark, Chat, type AppId } from "./chat";
import { useRoom, useWritten } from "./room";

/*
 * One lab report, and three places it is worked on. The report stays where it
 * is while the tab around it changes, and what was written in one is there in
 * the next.
 */

type Place = AppId | "spectra";
type Block = { id: string; type: string; text: string; attrs?: Record<string, unknown> };
const FIRST = (LAB_REPORT.content as { blocks: Block[] }).blocks;
const END = FIRST.length - 1;
const withNumbers = FIRST.map((block, index) => (index === END ? { ...block, text: `${block.text} At 35 °C it made 17.5 cm³ of carbon dioxide, about four times as much as at 15 °C.` } : block));
const withBetter: Block[] = [...withNumbers, { id: "r-c", type: "heading", text: "What I would do better", attrs: { level: 2 } }, { id: "r-c1", type: "paragraph", text: "I would measure every temperature three times and use the average." }];
const withLeo: Block[] = [...withBetter, { id: "r-c2", type: "paragraph", text: "The balloon at 45 °C leaked a little, so that result may be too low." }];

const PLACES: { id: Place; name: string; host: string; path: string; ask?: string; say?: string; from: Block[]; to: Block[] }[] = [
  { id: "chatgpt", name: "ChatGPT", host: "chatgpt.com", path: "/c/lab-report", ask: "Finish my conclusion with my numbers", say: "Done. The numbers come from your results table.", from: FIRST, to: withNumbers },
  { id: "claude", name: "Claude", host: "claude.ai", path: "/chat/lab-report", ask: "What is still missing from my lab report?", say: "The criteria ask for one thing you would do better next time. I've added it at the end for you to check.", from: withNumbers, to: withBetter },
  { id: "spectra", name: "Spectra", host: "spectra.ink", path: "/library/yeast-lab-report", from: withBetter, to: withLeo },
];
const TABS = PLACES.map(({ id, name }) => ({ id, name, mark: id === "spectra" ? <SpectraMark size={17} /> : <AppMark app={id} size={16} /> }));
const doc = (blocks: Block[]) => ({ blocks });
const START = { ...LAB_REPORT, content: doc(FIRST) } as typeof LAB_REPORT;

export function Same() {
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const rooms = { chatgpt: useRoom("ca-same-chatgpt"), claude: useRoom("ca-same-claude") };
  const { lay, write, face } = useWritten("ca-same");
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const [at, setAt] = useState<Place>("chatgpt");
  const here = PLACES.find(({ id }) => id === at)!;
  const running = useRef<AbortController | null>(null);

  useLoop(sceneRef, {
    threshold: 0.35,
    open: async ({ wait, still }) => {
      lay(still ? { ...START, content: doc(withLeo) } : START);
      if (still) {
        rooms.chatgpt.talk.start([{ you: PLACES[0]!.ask! }, { it: PLACES[0]!.say! }]);
        rooms.claude.talk.start([{ you: PLACES[1]!.ask! }, { it: PLACES[1]!.say! }]);
      }
      await wait(1200);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const back = await theirs.done(beat);
      if (signal.aborted) return;
      if (round || back) lay(START);
      rooms.chatgpt.reset();
      rooms.claude.reset();
      setAt("chatgpt");
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted || theirs.now();
      const clock = { signal: own, wait };
      await wait(900);
      for (const place of PLACES) {
        if (over()) return;
        if (place !== PLACES[0]) {
          const you = hand(YOU, signal);
          await you.show(roomRef.current?.querySelector(`[data-tab="${place.id}"]`), [0.4, 0.6]);
          if (!over()) await you.press();
          void you.hide().then(() => you.remove());
          if (over()) return;
          setAt(place.id);
          await wait(1000);
        }
        if (over()) return;
        if (place.id !== "spectra") {
          const { talk } = rooms[place.id];
          await talk.type(place.ask!, wait);
          await wait(320);
          if (over()) return;
          talk.send(place.ask!);
          await wait(1100);
          if (over()) return;
          await Promise.all([talk.say(place.say!, wait), write(START, doc(place.from), doc(place.to), clock)]);
          await wait(1500);
        } else {
          await write(START, doc(place.from), doc(place.to), clock, LEO);
          await wait(4200);
        }
      }
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#9176e8", "#48b08c")} aria-labelledby="ca-same">
      <Thought id="ca-same" text="Start in one, carry on in another.">
        It is the same document in ChatGPT, in Claude and in Spectra. There is nothing to copy across, and your friends can be in it too.
      </Thought>
      <div
        ref={roomRef}
        className="hw-stage ca-same"
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) running.current?.abort();
        }}
        onKeyDownCapture={theirs.on.onKeyDownCapture}
      >
        <Scaled width={1200} height={680} shortest={600} least={0.8}>
          <Chrome tab="" mark={null} host={here.host} path={here.path} tabs={TABS} at={at} onTab={(id) => setAt(id as Place)}>
            <div className="ca-share" data-at={at}>
              {(["chatgpt", "claude"] as const).map((app) => (
                <div key={app} className="ca-share-chat" data-open={app === at || undefined} inert={app !== at}>
                  <Chat app={app} title="Lab report" lines={rooms[app].lines} draft={rooms[app].draft} onDraft={rooms[app].setDraft} onSend={(text) => void rooms[app].ask(text)} onTake={rooms[app].take} />
                </div>
              ))}
              <div className="ca-share-paper">
                <header aria-hidden={at === "spectra" || undefined}><SpectraMark size={20} /><b>Spectra</b></header>
                <div className="ca-beside-room">{face}</div>
              </div>
            </div>
          </Chrome>
        </Scaled>
        {layer}
      </div>
      <ul className="ca-share-names" aria-label="Where the report is open">
        {PLACES.map(({ id, name }) => (
          <li key={id}>
            <button
              type="button"
              aria-current={id === at || undefined}
              onClick={() => {
                running.current?.abort();
                setAt(id);
              }}
            >
              {id === "spectra" ? <SpectraMark size={22} /> : <AppMark app={id} size={20} />}
              {id === "spectra" ? name : APPS[id].name}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
