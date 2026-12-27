"use client";

import { useEffect, useRef, useState } from "react";
import { Thought, tone } from "../how-it-works/thought";
import type { Os } from "../outside/os";
import { AppIcon } from "./computer";
import { Download, fileFor, NAMES } from "./download";
import { Apple, FolderIcon, Windows } from "./marks";
import { Hills, Petals } from "./pictures";
import { useWhich } from "./which";

/* Where it is downloaded, for either computer, and what to do with the file. */

const STEPS: Record<Os, [string, string][]> = {
  mac: [
    ["Open the file you downloaded", "Drag Spectra into Applications, then open it."],
    ["If your Mac won't open it", "Go to System Settings, then Privacy & Security, and choose Open Anyway beside Spectra. It only asks once."],
    ["Sign in and choose a folder", "Your files start to come in."],
  ],
  windows: [
    ["Open the file you downloaded", "It installs in a few seconds and opens Spectra."],
    ["If Windows stops it", "Choose More info, then Run anyway."],
    ["Sign in and choose a folder", "Your files start to come in."],
  ],
};

export function Install() {
  const { os, away } = useWhich();
  const order: Os[] = os === "windows" ? ["windows", "mac"] : ["mac", "windows"];
  return (
    <section className="hw-scene" id="download" data-lay="middle" {...tone("#5a8fd8", "#f0a07c")} aria-labelledby="dk-install">
      <Thought id="dk-install" text="Get Spectra for desktop.">
        Set it up once. It opens by itself when your computer starts, keeps your files the same while you work, and updates itself.
      </Thought>
      <div className="hw-stage dk-both">
        {order.map((each) => (
          <article key={each} className="dk-one">
            <Arriving os={each} />
            <h3>{each === "mac" ? <Apple size={22} /> : <Windows size={20} />}{NAMES[each]}</h3>
            {away ? null : (
              <div className="dk-one-get">
                <Download os={each} />
                {each === "mac" ? <a className="dk-intel" href={`${fileFor("mac")}?arch=x64`} rel="noopener">For a Mac with an Intel chip</a> : null}
              </div>
            )}
            <ol>
              {STEPS[each].map(([what, how]) => <li key={what}><strong>{what}</strong><span>{how}</span></li>)}
            </ol>
          </article>
        ))}
        {away ? <Download /> : null}
      </div>
    </section>
  );
}

/** The file becoming the program: into Applications on a Mac, by itself on Windows. */
function Arriving({ os }: { os: Os }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setSeen(Boolean(entry?.isIntersecting)), { threshold: 0.5 });
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="dk-arriving" data-os={os} data-seen={seen || undefined} aria-hidden>
      {os === "mac" ? <Hills /> : <Petals />}
      {os === "mac" ? (
        <div className="dk-image">
          <span className="wx-lights"><i /><i /><i /></span><b>Spectra</b>
          <span className="dk-image-app"><AppIcon size={84} /><small>Spectra</small></span>
          <svg viewBox="0 0 60 20" width="60" height="20"><path d="M2 10h52m-9-8 9 8-9 8" fill="none" stroke="#b9b9c2" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="dk-image-into"><FolderIcon mac size={92} /><small>Applications</small></span>
        </div>
      ) : (
        <div className="dk-setup">
          <span className="dk-setup-app"><AppIcon size={84} /></span>
          <b>Spectra</b>
          <span className="dk-setup-bar"><i /></span>
        </div>
      )}
    </div>
  );
}
