"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { dim, shine } from "../spectra/light/light";
import { useNear } from "../kit/build";

/*
 * The end: who makes it, and the question from the top again, now as the way
 * in. Spectra comes through a school, so a student gets a message to send to a
 * teacher and a teacher asks for it here (the same guarded /api/contact the
 * other landing page uses).
 */

type Who = "student" | "teacher";
type Sending = { state: "idle" } | { state: "sending" } | { state: "sent"; email: string } | { state: "failed"; message: string };

const messageFor = (work: string, origin: string) =>
  `Hi! I found Spectra. It keeps everything for a piece of work in one place: the instructions, my files, my draft and what to do next. I'd like to use it for my ${work}. Could our class try it? ${origin}/landing/work`;

/** A piece of the work, showing out of its sleeve. */
export type Paper = { title: string; lines: string[] };
type StartProps = { name: string; typed: string; papers: [Paper, Paper, Paper]; onName: (name: string) => void };

export function Ending(props: StartProps) {
  return (
    <>
      <section className="wk-letter" aria-label="From the person who makes Spectra">
        <div>
          <p>Hi, I&rsquo;m Pablo. I&rsquo;m a student, and I make Spectra.</p>
          <p>Schoolwork ends up in too many places. I wanted to open my work and just carry on.</p>
          <p>If you try it and something is wrong or missing, tell me and I&rsquo;ll fix it.</p>
          <p className="wk-letter-name">Pablo</p>
        </div>
      </section>
      <Start {...props} />
    </>
  );
}

/** The way in, and the foot of the page: every page of the landing ends on it. */
export function Start({ name, typed, papers, onName }: StartProps) {
  const formRef = useRef<HTMLDivElement>(null);
  const near = useNear(formRef, "0px 0px -25% 0px");
  const [who, setWho] = useState<Who>("student");
  // Said to the bar itself: a rule on the page that looks for this section restyles every open editor.
  useEffect(() => {
    const bar = document.querySelector(".wk-header");
    const node = formRef.current;
    if (!bar || !node) return;
    // It comes back when they scroll up again.
    const observer = new IntersectionObserver(([entry]) => bar.toggleAttribute("data-away", Boolean(entry && (entry.isIntersecting || entry.boundingClientRect.top < 0))), { rootMargin: "0px 0px -25% 0px" });
    observer.observe(node);
    return () => {
      observer.disconnect();
      bar.removeAttribute("data-away");
    };
  }, []);
  useEffect(() => {
    if (!near) return;
    shine("wk-end", { el: formRef.current, hues: [0, 6], strength: 0.22, flow: 0.5, rx: 120, ry: 90, halo: { radius: 28 }, ease: 1200 });
    return () => dim("wk-end", 200);
  }, [near]);

  return (
    <>
      <section className="wk-end" id="start">
        <div className="wk-end-sleeve" ref={formRef}>
          <span className="wk-end-back" aria-hidden>
            {papers.map(({ title, lines }) => (
              <span key={title}>
                <b>{title}</b>
                {lines.map((line) => <span key={line}>{line}</span>)}
              </span>
            ))}
          </span>
          <div className="wk-end-card">
            <h2>
              <label htmlFor="wk-name-end">What are you working on?</label>
            </h2>
            <input id="wk-name-end" className="wk-end-name" value={typed} maxLength={34} autoComplete="off" spellCheck={false} onChange={(event) => onName(event.target.value)} onFocus={(event) => event.target.select()} />
            <div className="wk-who" role="radiogroup" aria-label="Who you are">
              {(["student", "teacher"] as const).map((each) => (
                <button key={each} type="button" role="radio" aria-checked={who === each} onClick={() => setWho(each)}>
                  {each === "student" ? "I'm a student" : "I'm a teacher"}
                </button>
              ))}
            </div>
            {who === "student" ? <ForStudents work={name} /> : <ForTeachers />}
          </div>
        </div>
      </section>

      <footer className="wk-footer">
        <span>Spectra</span>
        <nav aria-label="Legal">
          <Link href="/legal/privacy">Privacy</Link>
          <Link href="/legal/terms">Terms</Link>
          <Link href="/legal/cookies">Cookies</Link>
        </nav>
      </footer>
    </>
  );
}

function ForStudents({ work }: { work: string }) {
  const [origin, setOrigin] = useState("https://spectra.school");
  const [copied, setCopied] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  const message = messageFor(work, origin);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="wk-student">
      <p>You get Spectra through your school. Send this to a teacher:</p>
      <blockquote>{message}</blockquote>
      <div>
        <button type="button" className="wk-button" onClick={copy}>
          <Icon name={copied ? "check" : "copy"} size={17} />
          {copied ? "Copied" : "Copy the message"}
        </button>
        <a className="wk-button" data-tone="plain" href={`mailto:?subject=${encodeURIComponent("Could our class try Spectra?")}&body=${encodeURIComponent(message)}`}>
          <Icon name="mail" size={17} />
          Open in email
        </a>
      </div>
      <p>
        Already have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </div>
  );
}

function ForTeachers() {
  const opened = useRef(0);
  const [sending, setSending] = useState<Sending>({ state: "idle" });
  useEffect(() => {
    opened.current = Date.now();
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    setSending({ state: "sending" });
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "walkthrough",
          name: value("name"),
          email: value("email"),
          school: value("school"),
          role: "Teacher",
          message: "",
          usesManageBac: false,
          website: value("website"),
          elapsedMs: Date.now() - opened.current,
        }),
      });
      const result = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.ok) setSending({ state: "sent", email: value("email") });
      else setSending({ state: "failed", message: result.error ?? "That didn't send. Try again." });
    } catch {
      setSending({ state: "failed", message: "That didn't send. Check your connection and try again." });
    }
  };
  if (sending.state === "sent")
    return (
      <p className="wk-sent" role="status">
        Sent. We&rsquo;ll write to {sending.email}.
      </p>
    );
  return (
    <form className="wk-teacher" onSubmit={submit}>
      <label>
        Your name
        <input name="name" autoComplete="name" required />
      </label>
      <label>
        School
        <input name="school" autoComplete="organization" required />
      </label>
      <label>
        School email
        <input name="email" type="email" autoComplete="email" required />
      </label>
      {/* Only bots fill this in. */}
      <label className="wk-trap" aria-hidden>
        Website
        <input name="website" tabIndex={-1} autoComplete="off" />
      </label>
      {sending.state === "failed" ? <p role="alert">{sending.message}</p> : null}
      <button type="submit" className="wk-button" disabled={sending.state === "sending"}>
        {sending.state === "sending" ? "Sending" : "Ask to try it with a class"}
      </button>
    </form>
  );
}
