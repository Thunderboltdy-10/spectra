"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { Choice } from "../choice";
import { useTheirs } from "../how-it-works/theirs";
import { tone } from "../how-it-works/thought";
import { Chrome } from "../outside/chrome";
import { ASKS } from "./answers";
import { APPS, AppMark, type AppId } from "./chat";
import { OPTIONS, useChosen } from "./chosen";
import { Room, useRoom } from "./room";

/*
 * ChatGPT or Claude in the browser, whichever they use. Something is asked
 * for, and Spectra opens beside the chat and makes it there. The chat and
 * what was made are both there to use.
 */

const STORY: Record<AppId, string[]> = { chatgpt: [ASKS.notes, ASKS.slides], claude: [ASKS.slides, ASKS.notes] };
/** The page in each one's own colours. */
export const HUES: Record<AppId, [string, string]> = { chatgpt: ["#48b08c", "#4f9fe6"], claude: ["#e58a5c", "#ffab4a"] };

/** The browser, the same at the top of the page and at its end. */
export function InBrowser({ app, children }: { app: AppId; children: ReactNode }) {
  return (
    <Scaled width={1240} height={650} shortest={600} least={0.8}>
      <Chrome tab={APPS[app].name} mark={<AppMark app={app} size={16} />} host={APPS[app].host} path={app === "claude" ? "/new" : ""}>{children}</Chrome>
    </Scaled>
  );
}

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { app, choose } = useChosen();
  const { name } = APPS[app];

  useEffect(() => {
    if (roomRef.current) shine("ca-top", { el: roomRef.current, at: [0.62, 0.4], rx: 760, ry: 420, strength: 0.4, hues: app === "chatgpt" ? [3, 4.4] : [0.4, 1.6], flow: 0.5, ease: 1200 });
  }, [app]);

  return (
    <section ref={ref} className="ca-hero" {...tone(...HUES[app])}>
      <h1 key={app}>
        {`Keep ${name}. Add Spectra.`.split(" ").map((word, index) => (
          <span key={index} style={{ "--i": index, "--hue": index < 2 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
            {word}{" "}
          </span>
        ))}
      </h1>
      <p>Spectra opens inside {name}. Ask for something there and it is made as a real document, in the right class, ready for you to change.</p>
      <Choice label="I use" of={OPTIONS} at={app} onPick={choose} className="ca-hero-choice" />
      <div ref={roomRef} className="ca-top">
        <InBrowser app={app}>
          <Story key={app} app={app} scene={ref} />
        </InBrowser>
      </div>
    </section>
  );
}

function Story({ app, scene }: { app: AppId; scene: RefObject<HTMLElement | null> }) {
  const room = useRoom(`ca-top-${app}`);
  const theirs = useTheirs();

  useLoop(scene, {
    threshold: 0.2,
    open: async ({ wait, still, signal }) => {
      if (still) await room.ask(STORY[app][0]!, { wait: () => Promise.resolve(), signal });
      else await wait(1100);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      const text = STORY[app][round % 2]!;
      room.reset();
      const whole = await room.play(async (clock) => {
        await clock.wait(round ? 900 : 300);
        await room.talk.type(text, clock.wait);
        await clock.wait(380);
      }, beat);
      if (whole && (await room.ask(text, beat))) await wait(5200);
    },
  });

  return (
    <div className="ca-story" {...theirs.on}>
      <Room app={app} title={room.lines.length ? "Respiration" : "New chat"} room={room} />
    </div>
  );
}
