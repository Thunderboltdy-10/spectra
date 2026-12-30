"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ThreadConversation } from "../components/conversation-part";
import { spectraBus } from "../events";
import { useRunTabs } from "../island/run-tabs";
import { useSpectraPreferences } from "../settings/preference-store";
import { practiceWork } from "./practice-world";
import { TRY_THESE } from "./practice-replies";
import { islandEnters } from "./island-entrance";
import { TOUR_LINES, tourIsland, type TourLine } from "./island-tour";
import { setSetupScene } from "./setup-scene";
import { StagePrism } from "./stage-prism";

/*
 * What Setup says over the whole window (08): hello, with Spectra's prism to
 * play with, and later the island, once there are works for it to be about.
 * The prism comes down and is the island's icon from then on. Nothing is laid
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

/** A choice whose effect is on the screen already: it can be changed until Continue is pressed. */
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

/** Hello, with the prism to turn. */
export function HelloStage({ name, account, onSignOut, onGo }: { name: string | null; account: string | null; onSignOut: () => void; onGo: () => void }) {
  return (
    <div className="stage-hello">
      <StagePrism wave />
      <div className="stage-words">
        <h1>Hi{name ? ` ${name}` : ""}, I&apos;m Spectra.</h1>
        <p>Your notes, your classes, your calendar and everything you make, in one place. And me, to work on it with you.</p>
        <Go onClick={onGo}>Let&apos;s go</Go>
        <button type="button" className="stage-account" onClick={onSignOut}>
          {account ? `Signed in as ${account}. ` : ""}Not you? Sign out
        </button>
      </div>
    </div>
  );
}

type Part = "meet" | "entering" | "rest" | "tour" | "send" | "yours";

/** The island: what it is, how it waits, one small job done in a work's chat, and then theirs to try. */
export function IslandStage({ phone, onIsland }: { phone: boolean; onIsland: (answer: { value: string; label: string }) => void }) {
  const prism = useRef<HTMLDivElement>(null);
  const { preferences, update } = useSpectraPreferences();
  const [part, setPart] = useState<Part>("meet");
  const [line, setLine] = useState<TourLine>("chat");
  const [rest, setRest] = useState<Rest>("icon");
  const [sending, setSending] = useState<"stay" | "side">(preferences.ai.openConversationAfterSend ? "side" : "stay");
  const leaving = useRef<AbortController | null>(null);
  const work = useRef<ReturnType<typeof practiceWork>>(null);

  // The prism comes down to where the island is, which opens as it always does.
  useEffect(() => {
    if (part !== "entering") return;
    const stop = new AbortController();
    // A moment, so an effect run twice (development) doesn't begin and undo one.
    const start = window.setTimeout(() => {
      work.current = practiceWork();
      void islandEnters(phone ? null : prism.current, stop.signal).then(() => {
        if (!stop.signal.aborted) setPart(phone ? "yours" : "rest");
      });
    }, 30);
    return () => {
      window.clearTimeout(start);
      stop.abort();
    };
  }, [part, phone]);

  useEffect(() => {
    if (part !== "tour") return;
    const stop = new AbortController();
    leaving.current = stop;
    const start = window.setTimeout(() => {
      const chat = (work.current ??= practiceWork());
      void (chat ? tourIsland(chat, setLine, stop.signal) : Promise.resolve()).finally(() => {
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

  if (part === "meet" || part === "entering")
    return (
      <div className="stage-hello" data-going={part === "entering" || undefined}>
        <StagePrism ref={prism} />
        <div className="stage-words" inert={part === "entering"}>
          <h1>Every work has one chat with me.</h1>
          <p>It lasts as long as the work does, so I always know where you stopped and what comes next. And it goes wherever you go.</p>
          <Go onClick={() => setPart("entering")}>Continue</Go>
        </div>
      </div>
    );

  if (part === "rest")
    return (
      <StageWords title="This is the island." about="It's on every page. The chats of your works are in it, and so is anything else you want to ask me.">
        <LiveChoice label="How the island waits for you" options={RESTS} value={rest} onPick={showRest}>
          <Go
            onClick={() => {
              update("ai", { islandWake: rest });
              setPart("tour");
            }}
          >
            Continue
          </Go>
          <p className="stage-note">You can change this later by pressing my icon on the island.</p>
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
          Skip this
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
              Continue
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
          One work, one chat. For anything else, start a new one. <strong>I know what&apos;s in all of them.</strong>
        </>
      }
    >
      <div className="stage-try">
        {TRY_THESE.map(({ text, work: inWork }) => (
          <button key={text} type="button" onClick={() => spectraBus.emit("island.compose", inWork && work.current ? { text, send: true, thread: work.current } : { fresh: true, text, send: true })}>
            {text}
          </button>
        ))}
      </div>
      <p className="stage-note">This is only practice. Nothing here is kept.</p>
      <Go onClick={() => onIsland({ value: `${phone ? "icon" : rest},${sending}`, label: RESTS.find((option) => option.value === rest)!.label })}>Continue</Go>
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
