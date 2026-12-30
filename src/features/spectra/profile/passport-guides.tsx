"use client";

import { useEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { useSetupScene } from "../onboarding/setup-scene";
import { AssistantGuide, useAssistantOffered } from "./assistant-guide";
import { MemoryGuide } from "./passport-import";

/*
 * The passport and the other AIs a person uses: what they know comes in, and
 * Spectra opens there. One at a time, a few steps each. While Setup asks about
 * it, the one it is about stands over everything else on the page (08).
 */

type Way = "bring" | "open";
const WAYS = [
  { value: "bring" as const, label: "Bring in what it knows" },
  { value: "open" as const, label: "Open Spectra there" },
];
const ABOUT: Record<Way, string> = {
  bring: "ChatGPT, Claude and Gemini already know you. Bring it over in a couple of minutes. Nothing is saved until you have checked it.",
  open: "Your Library, calendar and works beside your chats in ChatGPT or Claude. Nothing to install.",
};

export function PassportGuides() {
  const offered = useAssistantOffered();
  const [way, setWay] = useState<Way>("bring");
  const now = offered ? way : "bring";
  return (
    <section className="profile-section" aria-labelledby="passport-guides-title">
      <div className="profile-section-head">
        <h2 id="passport-guides-title">Your other AIs</h2>
        <p>{ABOUT[now]}</p>
      </div>
      {offered ? <Segmented className="guide-ways" label="What to do with them" options={WAYS} value={way} onChange={setWay} /> : null}
      <div className="passport-import" key={now}>
        {now === "bring" ? <MemoryGuide /> : <AssistantGuide />}
      </div>
    </section>
  );
}

/** The steps Setup has brought them here for, or nothing. */
export function SetupGuide() {
  const { passport } = useSetupScene();
  const section = useRef<HTMLElement>(null);
  const about = passport ? `${passport.part}:${passport.app}` : "";
  useEffect(() => {
    if (about) section.current?.closest(".spectra-page-scroll")?.scrollTo({ top: 0, behavior: "smooth" });
  }, [about]);
  if (!passport) return null;
  const { app, part } = passport;
  const host = app === "ChatGPT" || app === "Claude" ? app : null;
  return (
    <section ref={section} key={about} className="profile-section profile-guide" aria-labelledby="setup-guide-title">
      <div className="profile-section-head">
        <h2 id="setup-guide-title">{part === "open" && host ? `Open Spectra in ${host}` : `What ${app === "Other" ? "your AI" : app} knows about you`}</h2>
      </div>
      <div className="passport-import">{part === "open" && host ? <AssistantGuide only={host} /> : <MemoryGuide only={app} setup />}</div>
    </section>
  );
}
