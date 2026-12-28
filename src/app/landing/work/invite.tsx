"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { finishSleeve } from "@/features/spectra/work-units/finish/ceremony";
import { WorkFlap } from "@/features/spectra/work-units/finish/work-flap";
import { LETTER, LETTER_LIMITS } from "@/lib/school-letter";
import { prefersLessMotion } from "../kit/build";

/*
 * The letter that brings Spectra to a school, sticking out of a work. It writes
 * itself when it comes into view and again wherever the visitor fills something
 * in. A student sends it to someone at their school (/api/contact/school); a
 * teacher writes to us (/api/contact). Sending it closes the work the way the
 * app does: the letter drops in, the flap folds and the seal goes on.
 */

type Who = "student" | "teacher";
type Field = "school" | "from" | "to" | "email";
type Values = Record<Field, string>;
type Part = string | { blank: Field };
type Phase = { at: "writing" | "sending" | "going" | "sent" } | { at: "failed"; why: string };

const NOTHING: Values = { school: "", from: "", to: "", email: "" };
/** Names that take turns in the blanks until the visitor writes their own. */
const EXAMPLES: Values[] = [
  { to: "Ms Garcia", school: "Riverside School", from: "Leo", email: "ms.garcia@school.org" },
  { to: "Mr Okafor", school: "Northgate Academy", from: "Amara", email: "mr.okafor@school.org" },
  { to: "Dr Lindqvist", school: "Harbour International", from: "Noah", email: "dr.lindqvist@school.org" },
];
const LETTERS: Record<Who, readonly (readonly Part[])[]> = {
  student: LETTER,
  teacher: [
    ["Hi Pablo!"],
    ["I teach at ", { blank: "school" }, ". I'd like to try Spectra with one of my classes."],
    ["Write to me at ", { blank: "email" }, " and tell me how to start."],
    [{ blank: "from" }],
  ],
};
const FIELDS: Record<Who, { name: Field; label: string; type?: string; complete: string }[]> = {
  student: [
    { name: "school", label: "Your school", complete: "organization" },
    { name: "from", label: "Your name", complete: "given-name" },
    { name: "to", label: "Your teacher's name", complete: "off" },
    { name: "email", label: "Your teacher's email", type: "email", complete: "off" },
  ],
  teacher: [
    { name: "school", label: "Your school", complete: "organization" },
    { name: "from", label: "Your name", complete: "name" },
    { name: "email", label: "Your school email", type: "email", complete: "email" },
  ],
};
/** Between one word of the letter and the next, and one letter of a name, in milliseconds. */
const WORD = 24;
const CHAR = 30;
const LETTER_HUES = ["#ff647f", "#ff9a4a", "#d9a51f", "#2fae84", "#4f9fe6", "#8468e2"];

export function Invite({ near }: { near: boolean }) {
  const [who, setWho] = useState<Who>("student");
  const [values, setValues] = useState(NOTHING);
  const [example, setExample] = useState(0);
  const [phase, setPhase] = useState<Phase>({ at: "writing" });
  const [copied, setCopied] = useState(false);
  const sleeveRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLElement>(null);
  const frontRef = useRef<HTMLDivElement>(null);
  const openedAt = useRef(0);
  const playing = useRef<{ stop: () => void } | null>(null);
  const untouched = Object.values(values).every((value) => !value);
  const closed = phase.at === "going" || phase.at === "sent";

  useEffect(() => {
    openedAt.current = Date.now();
    return () => playing.current?.stop();
  }, []);

  useEffect(() => {
    if (!near || !untouched || closed || prefersLessMotion()) return;
    const timer = window.setInterval(() => !document.hidden && setExample((was) => (was + 1) % EXAMPLES.length), 4600);
    return () => window.clearInterval(timer);
  }, [closed, near, untouched, who]);

  const words = (field: Field) => values[field].trim() || EXAMPLES[example]![field];
  const plain = () => LETTERS[who].map((parts) => parts.map((part) => (typeof part === "string" ? part : values[part.blank].trim() || "…")).join("")).join("\n\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${plain()}\n\n${window.location.origin}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const close = () => {
    const sleeve = sleeveRef.current;
    const front = frontRef.current;
    if (!sleeve || !front || prefersLessMotion()) return setPhase({ at: "sent" });
    setPhase({ at: "going" });
    // On a phone the button is a screen below the flap.
    const above = front.getBoundingClientRect().top - 180;
    if (above < 0) window.scrollBy({ top: above, behavior: "smooth" });
    window.setTimeout(() => {
      const look = getComputedStyle(sleeve);
      const ceremony = finishSleeve(sleeve, {
        into: sleeve.closest<HTMLElement>(".wk-root") ?? document.body,
        mouth: front.offsetTop,
        colours: [look.getPropertyValue("--wk-a").trim() || "#4f9fe6", look.getPropertyValue("--wk-b").trim() || "#ff8a5c"],
        weight: 0.6,
        onSealed: () => setPhase({ at: "sent" }),
      });
      playing.current = ceremony;
    }, 640);
  };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (phase.at === "sending" || closed) return;
    const website = String(new FormData(event.currentTarget).get("website") ?? "");
    setPhase({ at: "sending" });
    const common = { school: values.school, email: values.email, website, elapsedMs: Date.now() - openedAt.current };
    try {
      const response = await fetch(who === "student" ? "/api/contact/school" : "/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(who === "student" ? { ...common, to: values.to, from: values.from } : { ...common, kind: "walkthrough", name: values.from, role: "Teacher", message: "", usesManageBac: false }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.ok) close();
      else setPhase({ at: "failed", why: result.error ?? "That didn't send. Try again." });
    } catch {
      setPhase({ at: "failed", why: "That didn't send. Check your connection and try again." });
    }
  };

  const again = () => {
    playing.current?.stop();
    playing.current = null;
    setValues((was) => ({ ...NOTHING, school: was.school, from: was.from }));
    openedAt.current = Date.now();
    setPhase({ at: "writing" });
  };

  const change = (field: Field, value: string) => {
    setValues((was) => ({ ...was, [field]: value }));
    if (phase.at === "failed") setPhase({ at: "writing" });
  };

  return (
    <div className="wk-post" ref={sleeveRef} data-phase={phase.at} data-closed={closed || undefined}>
      <span className="wk-post-back" aria-hidden />
      <WorkFlap />
      <div className="wk-post-window">
        <article className="wk-post-paper" ref={paperRef} aria-label="The letter">
          <header>
            <span>To <b data-example={!values.email && who === "student" ? "" : undefined}>{who === "student" ? words("email") : "Pablo at Spectra"}</b></span>
            <button type="button" onClick={copy} tabIndex={closed ? -1 : undefined}>
              <Icon name={copied ? "check" : "copy"} size={16} />
              {copied ? "Copied" : "Copy"}
            </button>
          </header>
          <Letter key={who} parts={LETTERS[who]} near={near} values={values} example={example} paper={paperRef} />
        </article>
      </div>
      <div className="wk-post-front" ref={frontRef}>
        <form onSubmit={send} inert={closed}>
          <div className="wk-post-top">
            <h2>{who === "student" ? "Bring Spectra to your school" : "Try it with a class"}</h2>
            <button type="button" className="wk-post-who" onClick={() => (setWho(who === "student" ? "teacher" : "student"), setPhase({ at: "writing" }))}>
              {who === "student" ? "I'm a teacher" : "I'm a student"}
            </button>
          </div>
          <div className="wk-post-fields" data-count={FIELDS[who].length}>
            {FIELDS[who].map(({ name, label, type, complete }) => (
              <label key={name}>
                {label}
                <input name={`wk-${name}`} type={type ?? "text"} required maxLength={LETTER_LIMITS[name]} autoComplete={complete} value={values[name]} onChange={(event) => change(name, event.target.value)} />
              </label>
            ))}
          </div>
          {/* Only bots fill this in. */}
          <label className="wk-trap" aria-hidden>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
          <div className="wk-post-foot">
            <button type="submit" className="wk-button" disabled={phase.at === "sending"}>
              {phase.at === "sending" ? "Sending" : "Send it"}
              <Icon name="arrowRight" size={18} />
            </button>
            <p role={phase.at === "failed" ? "alert" : undefined}>{phase.at === "failed" ? phase.why : who === "student" ? "We send this one letter and nothing else." : "We'll write back to you."}</p>
          </div>
        </form>
        <div className="wk-post-address" inert={!closed} role="status">
          {closed ? (
            <>
              <p>{who === "student" ? values.to : "Pablo"}</p>
              <span>{who === "student" ? `${values.school}. It's on its way.` : `It's on its way. We'll write to ${values.email}.`}</span>
              <button type="button" className="wk-button" data-tone="plain" data-size="small" onClick={again}>Write another</button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** The words, written once when they come into view, with a pen that goes along with them. */
function Letter({ parts, near, values, example, paper }: { parts: readonly (readonly Part[])[]; near: boolean; values: Values; example: number; paper: React.RefObject<HTMLElement | null> }) {
  const penRef = useRef<HTMLSpanElement>(null);
  const wordsRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"waiting" | "writing" | "written">("waiting");
  const was = useRef({ values, example });

  /** Takes the pen through places on the paper, each at its time. */
  const pen = (stops: { x: number; y: number; at: number }[], length: number) => {
    const node = penRef.current;
    if (!node || !stops.length || prefersLessMotion()) return;
    const place = ({ x, y }: { x: number; y: number }) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    // A long name is still being written when the next begins; the pen goes on to that one.
    let last = 0;
    const frames = stops.map((stop) => ({ transform: place(stop), offset: (last = Math.max(last, Math.min(1, stop.at / length))) }));
    if (frames[0]!.offset > 0) frames.unshift({ transform: getComputedStyle(node).transform, offset: 0 });
    node.animate([...frames, { transform: place(stops.at(-1)!), offset: 1 }], { duration: length, fill: "forwards" });
  };
  const endOf = (node: Element) => {
    const box = node.getBoundingClientRect();
    const base = paper.current!.getBoundingClientRect();
    return { x: box.right - base.left, y: box.bottom - base.top - box.height * 0.24 };
  };

  useLayoutEffect(() => {
    const root = wordsRef.current;
    if (!near || !root || state !== "waiting") return;
    if (prefersLessMotion()) return setState("written");
    const all = [...root.querySelectorAll("[data-word]")];
    const length = all.length * WORD + 200;
    pen(all.map((word, index) => ({ ...endOf(word), at: index * WORD + 60 })), length);
    setState("writing");
    const timer = window.setTimeout(() => setState("written"), length + 420);
    return () => window.clearTimeout(timer);
    // It is written once, for as long as this letter is the one shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near]);

  // What changed is where the pen goes next.
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { values, example };
    const root = wordsRef.current;
    if (!root || state === "waiting") return;
    const blanks = [...root.querySelectorAll<HTMLElement>("[data-blank]")];
    const changed = blanks.filter((node) => {
      const field = node.dataset.blank as Field;
      return before.values[field] !== values[field] || (before.example !== example && !values[field]);
    });
    if (!changed.length) return;
    if (changed.length === 1) return pen([{ ...endOf(changed[0]!), at: 110 }], 120);
    const stops: { x: number; y: number; at: number }[] = [];
    changed.forEach((node, index) => {
      const from = index * TURN;
      const chars = [...node.querySelectorAll("i")];
      for (const [at, char] of chars.entries()) stops.push({ ...endOf(char), at: from + at * CHAR + 60 });
    });
    pen(stops.sort((a, b) => a.at - b.at), Math.max(...stops.map((stop) => stop.at)) + 60);
    // The pen only follows the words.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, example, state]);

  let count = 0;
  let blank = 0;
  return (
    <div className="wk-post-words" ref={wordsRef} data-state={state}>
      {parts.map((line, row) => (
        <p key={row}>
          {line.map((part, column) => {
            if (typeof part !== "string") {
              const mine = values[part.blank];
              const text = mine.trim() ? mine : EXAMPLES[example]![part.blank];
              const turn = blank++;
              return (
                <span key={column} className="wk-blank" data-word data-blank={part.blank} data-example={mine.trim() ? undefined : ""} style={{ "--i": count++ } as CSSProperties}>
                  {[...text].map((char, at) => (
                    <i key={mine.trim() ? `${at}${char}` : `${example}-${at}`} style={{ "--d": mine.trim() || state !== "written" ? "0ms" : `${turn * TURN + at * CHAR}ms`, "--c": LETTER_HUES[at % LETTER_HUES.length] } as CSSProperties}>
                      {char}
                    </i>
                  ))}
                </span>
              );
            }
            return part.split(/(?<= )/).map((word, at) => (
              <span key={`${column}-${at}`} className="wk-word" data-word style={{ "--i": count++, "--c": LETTER_HUES[count % LETTER_HUES.length] } as CSSProperties}>{word}</span>
            ));
          })}
        </p>
      ))}
      <span className="wk-pen" ref={penRef} aria-hidden>
        <svg viewBox="0 0 40 40" width="40" height="40">
          <path d="M2 38 6.6 25.4 28.6 3.4a4.2 4.2 0 0 1 6 0l2 2a4.2 4.2 0 0 1 0 6L14.6 33.4Z" />
          <path d="M2 38 6.6 25.4 14.6 33.4Z" />
          <path d="M2 38 3.7 33.4 6.6 36.3Z" />
        </svg>
      </span>
    </div>
  );
}

/** Between one name being written and the next, when all of them change. */
const TURN = 480;
