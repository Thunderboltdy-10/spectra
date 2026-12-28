"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useNear } from "../kit/build";
import { dim, shine } from "../spectra/light/light";
import { Invite } from "./invite";

/*
 * The end of every landing page: who makes it, and beside it the letter that
 * brings Spectra to a school, in a work of its own.
 */

export function Ending() {
  const inviteRef = useRef<HTMLDivElement>(null);
  const near = useNear(inviteRef, "0px 0px -20% 0px");
  useEffect(() => {
    if (!near) return;
    shine("wk-end", { el: inviteRef.current, hues: [0, 6], strength: 0.22, flow: 0.5, rx: 120, ry: 90, halo: { radius: 28 }, ease: 1200 });
    return () => dim("wk-end", 200);
  }, [near]);
  return (
    <>
      <section className="wk-end" id="start">
        <div className="wk-letter" data-near={near || undefined}>
          <p>Hi, I&rsquo;m Pablo. I&rsquo;m a student, and I make Spectra.</p>
          <p>Schoolwork ends up in too many places. I wanted to open my work and just carry on.</p>
          <p>If you try it and something is wrong or missing, tell me and I&rsquo;ll fix it.</p>
          <p className="wk-letter-name">Pablo</p>
        </div>
        <div className="wk-end-post" ref={inviteRef}>
          <Invite near={near} />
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
