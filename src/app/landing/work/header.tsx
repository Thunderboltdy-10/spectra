"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Rows3, X } from "@/components/icons/glyph-icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { stillness } from "./film/engine";
import { BEAT } from "./film/script";

/*
 * The page's own bar. The four places are pages still to be made: until they
 * are, "How it works" plays this page's story and the others say so.
 */

const PLACES = ["How it works", "I already use ChatGPT or Claude", "Desktop app", "Connectors"] as const;

export function Header() {
  const [open, setOpen] = useState(false);
  const [soon, setSoon] = useState<string | null>(null);
  useEffect(() => {
    if (!soon) return;
    const timer = window.setTimeout(() => setSoon(null), 2200);
    return () => window.clearTimeout(timer);
  }, [soon]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const go = (place: (typeof PLACES)[number]) => {
    if (place !== "How it works") return setSoon(place);
    setOpen(false);
    window.scrollTo({ top: window.innerHeight * BEAT * 1.9, behavior: stillness() ? "auto" : "smooth" });
  };
  return (
    <header className="wk-header">
      <Link href="/" className="wk-brand" aria-label="Spectra home">
        <PrismLoader size={24} optics="dormant" interactive />
        <span>Spectra</span>
      </Link>
      <nav aria-label="Spectra">
        <ul id="wk-places" className="wk-places" data-open={open || undefined}>
          {PLACES.map((place) => (
            <li key={place}>
              <button type="button" onClick={() => go(place)}>{place}</button>
              {soon === place ? <span className="wk-soon" role="status">This page is coming soon</span> : null}
            </li>
          ))}
        </ul>
      </nav>
      <div className="wk-account">
        <Link href="/sign-in">Sign in</Link>
        <a href="#start" className="wk-button" data-size="small">Get Spectra</a>
        <button type="button" className="wk-menu" aria-label={open ? "Close the menu" : "Open the menu"} aria-expanded={open} aria-controls="wk-places" onClick={() => setOpen((was) => !was)}>
          {open ? <X size={20} /> : <Rows3 size={20} />}
        </button>
      </div>
    </header>
  );
}
