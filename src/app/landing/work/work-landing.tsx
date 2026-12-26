"use client";

import "../../../styles/spectra-landing.css";
import "../../../styles/spectra-landing-work.css";
import "../../../styles/spectra-landing-work-outside.css";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { LightField } from "../spectra/light/light-field";
import { stillness } from "./film/engine";
import { Backdrop } from "./backdrop";
import { BEAT } from "./film/script";
import { SUBJECTS } from "./film/subjects";
import { Ending } from "./ending";
import { outsideFonts } from "./outside/fonts";
import { Stage } from "./stage";

const TITLE = "Open your assignment and everything is there.".split(" ");

export function WorkLanding() {
  const [subject, setSubject] = useState(SUBJECTS[0]!);
  // Until the visitor writes a name of their own, it is the subject's.
  const [own, setOwn] = useState<string | null>(null);
  const typed = own ?? subject.work;
  const name = typed.trim() || "Your assignment";
  const onward = () => window.scrollTo({ top: window.innerHeight * BEAT * 2.5, behavior: stillness() ? "auto" : "smooth" });
  const subjects = (
    <div className="wk-subjects" role="group" aria-label="See it for another subject">
      {SUBJECTS.map((each) => (
        <button key={each.id} type="button" aria-pressed={each === subject} onClick={() => setSubject(each)}>
          {each.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`sp-root wk-root ${outsideFonts}`} style={{ "--wk-a": subject.colours[0], "--wk-b": subject.colours[1] } as CSSProperties}>
      <Backdrop subject={subject} />
      <LightField />
      <header className="wk-header">
        <Link href="/" aria-label="Spectra home">
          <PrismLoader size={24} optics="dormant" interactive />
          <span>Spectra</span>
        </Link>
        <nav aria-label="Account">
          <Link href="/sign-in">Sign in</Link>
          <a href="#start" className="wk-button" data-size="small">Get Spectra</a>
        </nav>
      </header>
      <main className="sp-main">
        <Stage subject={subject} name={name} foot={subjects}>
          <h1>
            {TITLE.map((word, index) => (
              <span key={index} style={{ "--i": index, "--hue": index < 4 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
                {word}{" "}
              </span>
            ))}
          </h1>
          <form
            className="wk-ask"
            onSubmit={(event) => {
              event.preventDefault();
              (document.activeElement as HTMLElement | null)?.blur();
              onward();
            }}
          >
            <label htmlFor="wk-name">What are you working on?</label>
            <div>
              <input id="wk-name" value={typed} maxLength={34} autoComplete="off" spellCheck={false} onChange={(event) => setOwn(event.target.value)} onFocus={(event) => event.target.select()} />
              <button type="submit" className="wk-button">Show me</button>
            </div>
          </form>
        </Stage>
        <Ending name={name} onName={setOwn} typed={typed} />
      </main>
    </div>
  );
}
