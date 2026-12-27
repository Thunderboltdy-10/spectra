"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Rows3, X } from "@/components/icons/glyph-icons";
import { PrismLoader } from "@/components/spectra-prism-optic";

/* The pages' own bar. The places without an address are still to be made, and say so. */

const PLACES: { name: string; href?: string }[] = [
  { name: "How it works", href: "/landing/work/how-it-works" },
  { name: "I already use ChatGPT or Claude", href: "/landing/work/chatgpt-and-claude" },
  { name: "Desktop app", href: "/landing/work/desktop" },
  { name: "Connectors" },
];

export function Header({ at }: { at?: string }) {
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
  return (
    <header className="wk-header">
      <Link href="/landing/work" className="wk-brand" aria-label="Spectra home">
        <PrismLoader size={24} optics="dormant" interactive />
        <span>Spectra</span>
      </Link>
      <nav aria-label="Spectra">
        <ul id="wk-places" className="wk-places" data-open={open || undefined}>
          {PLACES.map(({ name, href }) => (
            <li key={name}>
              {href ? <Link href={href} aria-current={at === name ? "page" : undefined}>{name}</Link> : <button type="button" onClick={() => setSoon(name)}>{name}</button>}
              {soon === name ? <span className="wk-soon" role="status">This page is coming soon</span> : null}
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
