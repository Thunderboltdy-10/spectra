"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Thought, tone } from "../how-it-works/thought";
import { ASKS } from "./answers";
import { APPS, Chat, type AppId } from "./chat";
import { otherOf, useChosen } from "./chosen";
import { HUES, InBrowser } from "./hero";
import type { Line } from "./talk";

/*
 * The one the page was shown in is done, and the other is waiting. Taking it
 * carries its window up to the top of the page, and everything plays in it.
 */

const SAID: Line[] = [
  { id: 1, who: "you", text: ASKS.cards },
  { id: 2, who: "it", text: "You know seven of the eight now. The last one is the link reaction.", done: true },
  { id: 3, who: "you", text: "Thanks. That's everything for the test" },
  { id: 4, who: "it", text: "Your notes, slides and flashcards are all in Biology SL. Good luck!", done: true },
];
const noop = () => undefined;

export function Again() {
  const { app, seen, again } = useChosen();
  const other = otherOf(app);
  const both = seen.includes(other);
  const { name } = APPS[other];
  return (
    <section className="hw-scene" data-lay="middle" {...tone(...HUES[other])} aria-labelledby="ca-again">
      <Thought id="ca-again" text={both ? "That is both of them." : `Use ${name} too?`}>
        {both ? "You get the same Spectra in each, with the same Library. See either one again, or connect the one you use." : `Everything you just saw works in ${name} as well, with the same Library.`}
      </Thought>
      <Pair app={app} both={both} onTake={again} />
    </section>
  );
}

function Pair({ app, both, onTake }: { app: AppId; both: boolean; onTake: (app: AppId, from: HTMLElement) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [reached, setReached] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setReached(true), { threshold: 0.45 });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="hw-stage ca-again" data-reached={reached || undefined}>
      {[app, otherOf(app)].map((each, index) => (
        <Waiting key={each} app={each} done={index === 0} text={index === 0 || both ? `See ${APPS[each].name} again` : `See it in ${APPS[each].name}`} onTake={(from) => onTake(each, from)} />
      ))}
    </div>
  );
}

/** Its window as it stands at the top of the page, small. */
function Waiting({ app, done, text, onTake }: { app: AppId; done: boolean; text: string; onTake: (from: HTMLElement) => void }) {
  const roomRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1240, scale: 0.4, height: 300 });
  useEffect(() => {
    const room = roomRef.current;
    const inner = windowRef.current;
    if (!room || !inner) return;
    const read = () => {
      const width = document.querySelector<HTMLElement>(".ca-top")?.offsetWidth ?? 1240;
      const scale = room.clientWidth / width;
      setSize({ width, scale, height: inner.offsetHeight * scale });
    };
    read();
    const sized = new ResizeObserver(read);
    sized.observe(room);
    sized.observe(inner);
    return () => sized.disconnect();
  }, []);
  const take = () => windowRef.current && onTake(windowRef.current);
  return (
    <div className="ca-waiting" data-done={done || undefined}>
      <div ref={roomRef} className="ca-waiting-room" style={{ height: size.height }} onClick={take}>
        <div ref={windowRef} className="ca-waiting-window" style={{ width: size.width, transform: `scale(${size.scale})` }} inert>
          <InBrowser app={app}>
            <Chat app={app} title={done ? "Respiration" : "New chat"} lines={done ? SAID : []} draft="" onDraft={noop} onSend={noop} />
          </InBrowser>
        </div>
        {done ? <span className="ca-done" aria-hidden><Icon name="check" size={34} />{Array.from({ length: 18 }, (_, index) => <i key={index} style={{ rotate: `${index * 20}deg` }} />)}</span> : null}
      </div>
      <button type="button" className="wk-button" data-tone={done ? "plain" : undefined} onClick={take}>{text}</button>
    </div>
  );
}
