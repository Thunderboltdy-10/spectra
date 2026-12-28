"use client";

import { useEffect, useRef, useState } from "react";
import { SpectraMark } from "@/components/spectra-mark";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { Choice } from "../choice";
import { GuideProvider, Isle, useGuide } from "../how-it-works/guide";
import { LAB_REPORT } from "../how-it-works/how-works";
import { LEO } from "../how-it-works/how-world";
import type { Clock } from "../how-it-works/written";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Chrome } from "../outside/chrome";
import { APPS, AppMark, type AppId } from "./chat";
import { OPTIONS, useChosen } from "./chosen";
import { Room, useRoom } from "./room";

/*
 * One Spectra, in three places. In ChatGPT or Claude it stands at the right of
 * the chat; on its own the chat goes and it takes the whole window. It is the
 * same Spectra all along, with the same report open in it.
 */

type Place = AppId | "spectra";
type Block = { id: string; type: string; text: string; attrs?: Record<string, unknown> };
const PLACES = [...OPTIONS, { id: "spectra" as const, name: "Spectra", mark: <SpectraMark size={19} /> }];

const FIRST = (LAB_REPORT.content as { blocks: Block[] }).blocks;
const NUMBERS: Block[] = FIRST.map((block, index) => (index === FIRST.length - 1 ? { ...block, text: `${block.text} At 35 °C it made 17.5 cm³ of carbon dioxide, about four times as much as at 15 °C.` } : block));
const BETTER: Block[] = [
  ...NUMBERS,
  { id: "r-c", type: "heading", text: "What I would do better", attrs: { level: 2 } },
  { id: "r-c1", type: "paragraph", text: "I would measure every temperature three times and use the average." },
];
const WITH_LEO: Block[] = [...BETTER, { id: "r-c2", type: "paragraph", text: "The balloon at 45 °C leaked a little, so that result may be too low." }];
const THERE = { ask: "Finish my conclusion. Use my own numbers.", say: "Done. The numbers come from your results, and the report is saved in Biology SL." };
/** The answers this window shows by itself. */
const SHOWN = ["how-better"];
const HERE = "Add what I would do better next time";
const doc = (blocks: Block[]) => ({ blocks });
const START = { ...LAB_REPORT, content: doc(FIRST) } as typeof LAB_REPORT;
const CARRIED = { ...LAB_REPORT, content: doc(NUMBERS) } as typeof LAB_REPORT;

export function One() {
  const answered = useRef<(key: string) => void>(() => undefined);
  return (
    <GuideProvider onStart={() => undefined} onAnswer={(reply) => answered.current(reply.key)}>
      <Scene answered={answered} />
    </GuideProvider>
  );
}

function Scene({ answered }: { answered: { current: (key: string) => void } }) {
  const { app, choose } = useChosen();
  const ref = useRef<HTMLDivElement>(null);
  const room = useRoom("ca-one");
  const { bring, write, open } = room.answering;
  const { talk, setFront, play, stop, shut } = room;
  const guide = useGuide();
  const theirs = useTheirs();
  const [alone, setAlone] = useState(false);
  const at = useRef(false);
  /** They chose where: it stays there, and only what is done there plays. */
  const held = useRef(false);
  /** The report already has its numbers in, from the chat. */
  const carried = useRef(false);
  /** The page asks the island itself, and writes what comes of it. */
  const asking = useRef(false);

  // The island is away while a chat is open, and its light with it.
  useEffect(() => {
    const page = document.documentElement;
    page.toggleAttribute("data-in-chat", !alone);
    return () => page.removeAttribute("data-in-chat");
  }, [alone]);

  const go = (next: boolean) => {
    if (at.current === next) return;
    at.current = next;
    setAlone(next);
    if (next) open();
    if (ref.current) flash({ el: ref.current, rx: 900, ry: 420, strength: 0.4, hues: next ? [3.4, 5.4] : [2.6, 4], hold: 500 });
  };
  const pick = (place: Place) => {
    stop();
    theirs.back();
    held.current = true;
    if (place !== "spectra") choose(place);
    go(place === "spectra");
  };

  const better = (clock: Clock) => write(LAB_REPORT, doc(NUMBERS), doc(BETTER), clock);
  // What a visitor asks for in the island is done as well.
  useEffect(() => void (answered.current = (key) => {
    if (key !== "how-better" || asking.current) return;
    setFront("work");
    void guide.clear();
    void play(better);
  }));

  const inChat = async (clock: Clock) => {
    carried.current = false;
    talk.start();
    bring(START);
    // On a phone there is room for one of them at a time, and the chat comes first.
    if ((ref.current?.clientWidth ?? 0) < 720) shut();
    await clock.wait(260);
    await talk.type(THERE.ask, clock.wait);
    await clock.wait(180);
    talk.send(THERE.ask);
    await clock.wait(500);
    open();
    await Promise.all([talk.say(THERE.say, clock.wait), write(LAB_REPORT, doc(FIRST), doc(NUMBERS), clock)]);
    carried.current = true;
  };
  const onItsOwn = async (clock: Clock) => {
    if (!carried.current) bring(CARRIED);
    carried.current = false;
    await clock.wait(750);
    asking.current = true;
    const reply = await guide.ask(HERE, { signal: clock.signal }).finally(() => (asking.current = false));
    await clock.wait(0);
    void guide.clear();
    if (!reply) return;
    await better(clock);
    await clock.wait(500);
    await write(LAB_REPORT, doc(BETTER), doc(WITH_LEO), clock, LEO);
    await clock.wait(1300);
    // And it is in the Library, like everything else.
    setFront("library");
    await clock.wait(2400);
    setFront("work");
  };

  useLoop(ref, {
    threshold: 0.25,
    open: ({ still }) => {
      bring(still ? CARRIED : START);
      if (still) talk.start([{ you: THERE.ask }, { it: THERE.say }]);
    },
    round: async (beat: Beat) => {
      if (await theirs.done(beat)) carried.current = false;
      if (beat.signal.aborted) return;
      const own = at.current;
      const whole = await play(own ? onItsOwn : inChat, beat);
      if (!whole || beat.signal.aborted) return;
      await play((clock) => clock.wait(held.current ? 3600 : own ? 900 : 1100), beat);
      if (!held.current && !theirs.now()) go(!own);
    },
  });

  const { name } = APPS[app];
  return (
    <section className="hw-scene" data-lay="middle" {...tone("#9176e8", "#48b08c")} aria-labelledby="ca-one">
      <Thought id="ca-one" text="In the chat, or on its own.">
        It is the same Spectra beside your chat and in its own window. Your report is one report in both, so nothing is ever copied across.
      </Thought>
      <Choice label="Where Spectra is open" hideLabel className="ca-one-where" of={PLACES} at={alone ? "spectra" : app} onPick={pick} />
      <div
        ref={ref}
        className="hw-stage ca-one"
        data-alone={alone || undefined}
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) stop();
        }}
        onKeyDownCapture={theirs.on.onKeyDownCapture}
      >
        <Scaled width={1240} height={680} shortest={620} least={0.8}>
          <Chrome tab={alone ? "Spectra" : name} mark={alone ? <SpectraMark size={16} /> : <AppMark app={app} size={16} />} host={alone ? "spectra.ink" : APPS[app].host} path="">
            <Room app={app} title="Lab report" room={room} alone={alone} />
          </Chrome>
        </Scaled>
        <div className="ca-one-isle" inert={!alone}>
          <Isle quiet={SHOWN} />
        </div>
      </div>
    </section>
  );
}
