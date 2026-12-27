"use client";

import { useRef, useState } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { Choice } from "../choice";
import { LAB_REPORT } from "../how-it-works/how-works";
import { LEO } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { APPS, AppMark } from "./chat";
import { useChosen } from "./chosen";
import { Room, useRoom } from "./room";

/*
 * One lab report. The chat writes in it; then the chat goes, and the same
 * report is open in Spectra with a friend in it. The report never leaves.
 */

type Place = "chat" | "spectra";
type Block = { id: string; type: string; text: string; attrs?: Record<string, unknown> };
const FIRST = (LAB_REPORT.content as { blocks: Block[] }).blocks;
const END = FIRST.length - 1;
const BETTER: Block[] = [
  ...FIRST.map((block, index) => (index === END ? { ...block, text: `${block.text} At 35 °C it made 17.5 cm³ of carbon dioxide, about four times as much as at 15 °C.` } : block)),
  { id: "r-c", type: "heading", text: "What I would do better", attrs: { level: 2 } },
  { id: "r-c1", type: "paragraph", text: "I would measure every temperature three times and use the average." },
];
const WITH_LEO: Block[] = [...BETTER, { id: "r-c2", type: "paragraph", text: "The balloon at 45 °C leaked a little, so that result may be too low." }];
const ASK = "Finish my lab report. Use my own numbers.";
const SAY = "Done. The numbers come from your results, and I added what you would do better next time.";
const doc = (blocks: Block[]) => ({ blocks });
const START = { ...LAB_REPORT, content: doc(FIRST) } as typeof LAB_REPORT;

export function CarryOn() {
  const { app } = useChosen();
  const { name } = APPS[app];
  const sceneRef = useRef<HTMLElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const room = useRoom(`ca-on-${app}`);
  const { lay, write, face } = useWritten(`ca-on-paper-${app}`);
  const theirs = useTheirs();
  const [at, setAt] = useState<Place>("chat");
  const running = useRef<AbortController | null>(null);

  useLoop(sceneRef, {
    threshold: 0.35,
    open: async ({ wait, still }) => {
      lay(still ? { ...START, content: doc(BETTER) } : START);
      if (still) room.talk.start([{ you: ASK }, { it: SAY }]);
      await wait(1200);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const back = await theirs.done(beat);
      if (signal.aborted) return;
      if (round || back) lay(START);
      room.reset();
      setAt("chat");
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted || theirs.now();
      const clock = { signal: own, wait };
      await wait(1000);
      if (over()) return;
      await room.talk.type(ASK, wait);
      await wait(320);
      if (over()) return;
      room.talk.send(ASK);
      await wait(1100);
      if (over()) return;
      await Promise.all([room.talk.say(SAY, wait), write(START, doc(FIRST), doc(BETTER), clock)]);
      await wait(1700);
      if (over()) return;
      setAt("spectra");
      if (paperRef.current) flash({ el: paperRef.current, rx: 900, ry: 420, strength: 0.4, hues: [3.4, 5.4], hold: 700 });
      await wait(1500);
      if (over()) return;
      await write(START, doc(BETTER), doc(WITH_LEO), clock, LEO);
      await wait(4600);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#9176e8", "#48b08c")} aria-labelledby="ca-on">
      <Thought id="ca-on" text="Carry on in Spectra.">
        What you made with {name} is already there, the same document. Nothing to copy across, and your friends can write in it with you.
      </Thought>
      <div
        className="hw-stage ca-on"
        data-at={at}
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) running.current?.abort();
        }}
        onKeyDownCapture={theirs.on.onKeyDownCapture}
      >
        <Scaled width={1200} height={660} shortest={660} least={0.8} className="ca-on-room">
          <div className="ca-on-chat" inert={at !== "chat"}>
            <Room app={app} title="Lab report" bare="sheet" room={room} />
          </div>
          <div ref={paperRef} className="ca-on-paper">{face}</div>
        </Scaled>
      </div>
      <Choice
        label="Where the report is open"
        hideLabel
        className="ca-on-where"
        of={[{ id: "chat", name: `In ${name}`, mark: <AppMark app={app} size={18} /> }, { id: "spectra", name: "In Spectra", mark: <SpectraMark size={19} /> }]}
        at={at}
        onPick={(place) => {
          running.current?.abort();
          setAt(place);
        }}
      />
    </section>
  );
}
