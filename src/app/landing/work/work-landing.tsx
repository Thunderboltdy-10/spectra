"use client";

import "../../../styles/spectra-landing.css";
import "../../../styles/spectra-landing-work.css";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { LightField } from "../spectra/light/light-field";
import { stillness } from "./film/engine";
import { BEAT } from "./film/script";
import { Ending } from "./ending";
import { Stage } from "./stage";

const START = "Economics IA";
const TITLE = "Open your assignment and everything is there.".split(" ");

export function WorkLanding() {
  const [typed, setTyped] = useState(START);
  const name = typed.trim() || "Your assignment";
  const onward = () => window.scrollTo({ top: window.innerHeight * BEAT * 1.7, behavior: stillness() ? "auto" : "smooth" });

  return (
    <div className="sp-root wk-root">
      <div className="wk-night" data-k="night" aria-hidden />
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
        <Stage name={name}>
          <h1>
            {TITLE.map((word, index) => (
              <span key={index} style={{ "--i": index, "--hue": `var(--wk-spectrum-${Math.min(5, index)})` } as CSSProperties}>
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
              <input id="wk-name" value={typed} maxLength={34} autoComplete="off" spellCheck={false} onChange={(event) => setTyped(event.target.value)} onFocus={(event) => event.target.select()} />
              <button type="submit" className="wk-button">Show me</button>
            </div>
          </form>
        </Stage>
        <Ending name={name} onName={setTyped} typed={typed} />
      </main>
    </div>
  );
}
