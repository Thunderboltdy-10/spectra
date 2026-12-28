"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ThreadConversation } from "../components/conversation-part";
import { spectraBus } from "../events";
import { useRunTabs } from "../island/run-tabs";
import { useSpectraPreferences } from "../settings/preference-store";
import { TRY_THESE } from "./practice-replies";
import { islandEnters } from "./island-entrance";
import { TOUR_LINES, tourIsland, type TourLine } from "./island-tour";
import { setSetupScene } from "./setup-scene";
import { StagePrism } from "./stage-prism";

/*
 * What Setup says over the whole window (08): hello, with Spectra's prism to
 * play with, then the island, which that same prism becomes. Nothing is laid
 * over Spectra's background here: the words stand on it. The island is the
 * real one, and every choice about it is seen on it as it is made.
 */

/** Words on the stage: a line to read, and one to say more. They change by giving way to the next. */
export function StageWords({ title, about, children, high, live }: { title: string; about?: ReactNode; children?: ReactNode; /** Up out of the way of a thread's card. */ high?: boolean; live?: boolean }) {
  return (
    <div className="stage-words" data-high={high || undefined} key={title}>
      <h1 aria-live={live ? "polite" : undefined}>{title}</h1>
      {about ? <p>{about}</p> : null}
      {children}
    </div>
  );
}

type Rest = "icon" | "prism" | "edge";
const RESTS: readonly { value: Rest; label: string; about: string }[] = [
  { value: "icon", label: "As my icon", about: "It opens as you come near. Try it." },
  { value: "prism", label: "Always open", about: "Ready to type in, on every page." },
  { value: "edge", label: "Out of sight", about: "Go to the bottom of the screen and it comes up." },
];
const SENDS = [
  { value: "stay", label: "Stay where I am", about: "The conversation waits in its tab, and its answer comes up when it's ready." },
  { value: "side", label: "Open it beside the page", about: "You can read along while I write. The page stays next to it." },
] as const;

/** A choice whose effect is on the screen already: it can be changed until Carry on is pressed. */
function LiveChoice<T extends string>({ label, options, value, onPick, children }: { label: string; options: readonly { value: T; label: string; about: string }[]; value: T | null; onPick: (value: T) => void; children: ReactNode }) {
  const about = options.find((option) => option.value === value)?.about;
  return (
    <div className="stage-choice">
      <div role="radiogroup" aria-label={label} className="stage-options">
        {options.map((option) => (
          <button key={option.value} type="button" role="radio" aria-checked={value === option.value} className="stage-option" onClick={() => onPick(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
      <p className="stage-about" key={about}>{about}</p>
      {children}
    </div>
  );
}

const Go = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) => (
  <Button variant="primary" className="stage-go" onClick={onClick} disabled={disabled}>
    {children}
  </Button>
);

type Part = "entering" | "rest" | "tour" | "send" | "yours";

export function SetupStage({ step, name, account, phone, again, onSignOut, onGo, onIsland }: { step: "hello" | "island"; name: string | null; account: string | null; phone: boolean; /** Come back to: the island is out already. */ again: boolean; onSignOut: () => void; onGo: () => void; onIsland: (answer: { value: string; label: string }) => void }) {
  const prism = useRef<HTMLDivElement>(null);
  const { preferences, update } = useSpectraPreferences();
  const [part, setPart] = useState<Part>(again ? "rest" : "entering");
  const [line, setLine] = useState<TourLine>("ask");
  const [rest, setRest] = useState<Rest>("icon");
  const [sending, setSending] = useState<"stay" | "side">(preferences.ai.openConversationAfterSend ? "side" : "stay");
  const leaving = useRef<AbortController | null>(null);

  // The prism goes to the foot of the screen and draws the island there.
  useEffect(() => {
    if (step !== "island" || part !== "entering") return;
    const stop = new AbortController();
    // A moment, so an effect run twice (development) doesn't begin and undo one.
    const start = window.setTimeout(() => {
      void islandEnters(phone ? null : prism.current, stop.signal).then(() => {
        if (!stop.signal.aborted) setPart(phone ? "yours" : "rest");
      });
    }, 30);
    return () => {
      window.clearTimeout(start);
      stop.abort();
    };
  }, [part, phone, step]);
  useEffect(() => {
    if (again) setSetupScene({ island: true, wake: "icon", held: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it opens
  }, []);

  useEffect(() => {
    if (part !== "tour") return;
    const stop = new AbortController();
    leaving.current = stop;
    const start = window.setTimeout(() => {
      void tourIsland(setLine, stop.signal).finally(() => {
        if (!stop.signal.aborted) setPart("send");
      });
    }, 30);
    return () => {
      window.clearTimeout(start);
      stop.abort("left");
    };
  }, [part]);

  const showRest = (value: Rest) => {
    setRest(value);
    update("ai", { islandWake: value });
    // Folding again is worth seeing again.
    if (value === rest && value !== "prism") {
      setSetupScene({ wake: "prism" });
      window.setTimeout(() => setSetupScene({ wake: value }), 700);
    } else setSetupScene({ wake: value });
  };
  const showSending = (value: "stay" | "side") => {
    setSending(value);
    update("ai", value === "side" ? { openConversationAfterSend: true, islandTabOpens: "side" } : { openConversationAfterSend: false });
  };

  if (step === "hello" || part === "entering")
    return (
      <div className="stage-hello" data-going={step === "island" || undefined}>
        <StagePrism ref={prism} still={step !== "hello"} />
        <div className="stage-words" inert={step === "island"}>
          <h1>Hi{name ? ` ${name}` : ""}, I&apos;m Spectra.</h1>
          <p>Your notes, your classes, your calendar and everything you make, in one place. And me, to work on it with you.</p>
          <Go onClick={onGo}>Let&apos;s go</Go>
          <button type="button" className="stage-account" onClick={onSignOut}>
            {account ? `Signed in as ${account}. ` : ""}Not you? Sign out
          </button>
        </div>
      </div>
    );

  if (part === "rest")
    return (
      <StageWords title="This is where you talk to me." about="I call it the island. It's on every page, so you never have to go looking for a chat.">
        <LiveChoice label="How the island waits for you" options={RESTS} value={rest} onPick={showRest}>
          <Go
            onClick={() => {
              update("ai", { islandWake: rest });
              setPart("tour");
            }}
          >
            Carry on
          </Go>
        </LiveChoice>
      </StageWords>
    );

  if (part === "tour")
    return (
      <>
        <StageWords high live title={TOUR_LINES[line].title} about={TOUR_LINES[line].about} />
        <button
          type="button"
          className="stage-skip"
          onClick={() => {
            leaving.current?.abort("left");
            setPart("send");
          }}
        >
          Skip the tour
        </button>
      </>
    );

  if (part === "send")
    return (
      <>
        <StageWords high title="When you send something, what should happen?">
          <LiveChoice label="After you send" options={SENDS} value={sending} onPick={showSending}>
            <Go
              onClick={() => {
                showSending(sending);
                setSetupScene({ wake: null });
                setPart("yours");
              }}
            >
              Carry on
            </Go>
          </LiveChoice>
        </StageWords>
        <SidePreview open={sending === "side"} />
      </>
    );

  return (
    <StageWords
      high
      title="Your turn."
      about={
        <>
          In other AIs you learn to stay in one chat, because it&apos;s the only one that knows you. Here every conversation does. <strong>Start a new one for each thing.</strong>
        </>
      }
    >
      <div className="stage-try">
        {TRY_THESE.map((text) => (
          <button key={text} type="button" onClick={() => spectraBus.emit("island.compose", { fresh: true, text, send: true })}>
            {text}
          </button>
        ))}
      </div>
      <p className="stage-note">This is only practice. Nothing here is kept.</p>
      <Go onClick={() => onIsland({ value: `${phone ? "icon" : rest},${sending}`, label: RESTS.find((option) => option.value === rest)!.label })}>Carry on</Go>
    </StageWords>
  );
}

/** The conversation opening beside the page, as it does after sending. */
function SidePreview({ open }: { open: boolean }) {
  const tabs = useRunTabs();
  const newest = [...tabs].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) return setShown(true);
    const timer = window.setTimeout(() => setShown(false), 420);
    return () => window.clearTimeout(timer);
  }, [open]);
  if (!shown || !newest) return null;
  return (
    <aside className={cn("stage-side")} data-out={!open || undefined} aria-label="A conversation beside the page" inert>
      <header>{newest.thread.title}</header>
      <ThreadConversation threadId={newest.threadId} compact />
    </aside>
  );
}
