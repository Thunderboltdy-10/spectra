"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { shine } from "../../spectra/light/light";
import { useHands } from "../../spectra/hands";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { tone } from "../how-it-works/thought";
import { Chrome } from "../outside/chrome";
import { ASKS } from "./answers";
import { APPS, AppMark, type AppId } from "./chat";
import { Room, useRoom } from "./room";

/*
 * ChatGPT and Claude in the browser, a tab each. Something is asked for, and
 * Spectra opens beside the chat and makes it there. It goes from one to the
 * other by itself; a tab, the chat and what was made are all there to use.
 */

const TITLE = "Keep ChatGPT and Claude. Add Spectra.".split(" ");
const ORDER: AppId[] = ["chatgpt", "claude"];
const STORY = { chatgpt: ASKS.notes, claude: ASKS.slides } as const;
const NAMES = { chatgpt: "Respiration notes", claude: "Slides on respiration" } as const;
export const TABS = ORDER.map((app) => ({ id: app, name: APPS[app].name, mark: <AppMark app={app} size={16} /> }));

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const rooms = { chatgpt: useRoom("ca-top-chatgpt"), claude: useRoom("ca-top-claude") };
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const [at, setAt] = useState<AppId>("chatgpt");
  const next = useRef<AppId | null>(null);
  const showing = useRef<AppId>("chatgpt");
  const hurry = useRef<() => void>(() => undefined);
  const go = (app: AppId) => {
    showing.current = app;
    setAt(app);
  };

  useEffect(() => {
    if (roomRef.current) shine("ca-top", { el: roomRef.current, at: [0.62, 0.4], rx: 760, ry: 420, strength: 0.4, hues: at === "chatgpt" ? [3, 4.4] : [0.4, 1.6], flow: 0.5, ease: 1200 });
  }, [at]);

  useLoop(ref, {
    threshold: 0.2,
    open: async ({ wait, still, signal }) => {
      if (still) await rooms.chatgpt.ask(STORY.chatgpt, { wait: () => Promise.resolve(), signal });
      else await wait(1300);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      const app = next.current ?? (round ? ORDER[(ORDER.indexOf(showing.current) + 1) % 2]! : "chatgpt");
      if (!next.current && app !== showing.current) {
        const you = hand(YOU, signal);
        const tab = roomRef.current?.querySelector(`[data-tab="${app}"]`);
        await you.show(tab, [0.4, 0.6]);
        if (!theirs.now() && !next.current) await you.press();
        void you.hide().then(() => you.remove());
        if (theirs.now()) return;
      }
      next.current = null;
      const room = rooms[app];
      room.reset();
      go(app);
      const whole = await room.play(async (clock) => {
        await clock.wait(800);
        await room.talk.type(STORY[app], clock.wait);
        await clock.wait(380);
      }, beat);
      if (!whole) return;
      if (await room.ask(STORY[app], beat)) await Promise.race([wait(5200), new Promise<void>((resolve) => (hurry.current = resolve))]);
    },
  });

  return (
    <section ref={ref} className="ca-hero" {...tone("#48b08c", "#e58a5c")}>
      <h1>
        {TITLE.map((word, index) => (
          <span key={index} style={{ "--i": index, "--hue": index < 3 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
            {word}{" "}
          </span>
        ))}
      </h1>
      <p>Spectra opens inside both. Ask for something there and it is made as a real document, in the right class, ready for you to change.</p>
      <div
        ref={roomRef}
        className="ca-top"
        {...theirs.on}
        onClickCapture={(event) => {
          const tab = (event.target as HTMLElement).closest<HTMLElement>("[data-tab]")?.dataset.tab as AppId | undefined;
          if (!tab || !event.isTrusted) return;
          // A tab shows what that one does, from its start.
          theirs.back();
          next.current = tab;
          rooms[showing.current].stop();
          hurry.current();
          go(tab);
        }}
      >
        <Scaled width={1240} height={650} shortest={600} least={0.8}>
          <Chrome tab="" mark={null} host={APPS[at].host} path={at === "chatgpt" ? "/c/respiration" : "/chat/respiration"} tabs={TABS} at={at}>
            {ORDER.map((app) => (
              <div key={app} className="ca-page" data-open={app === at || undefined} inert={app !== at}>
                <Room app={app} title={NAMES[app]} room={rooms[app]} />
              </div>
            ))}
          </Chrome>
        </Scaled>
        {layer}
      </div>
    </section>
  );
}
