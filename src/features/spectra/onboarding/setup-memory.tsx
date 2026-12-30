"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { PassportApp } from "../../../../shared/passport/prompts";
import { RuntimeLogo } from "../ai/runtime-logo";
import { useAssistantAddress, useAssistantGrants } from "../connections/assistant-connection";
import { AssistantGuide } from "../profile/assistant-guide";
import { MemoryGuide, useBrought } from "../profile/passport-import";
import { usePhone } from "../shell/phone";
import { Foot, MakeThem } from "./setup-answers";
import { setSetupScene } from "./setup-scene";
import type { SetupAnswer } from "./setup-script";

/*
 * The other AI they use, asked in Setup (08). It is answered here and done on
 * their Passport, beside this: what it knows comes in first, then Spectra can
 * be opened from there. Each is noticed as it happens, and once there is
 * nothing left to do Setup goes on by itself. A phone has no room for both, so
 * the steps are here.
 */

const AIS: readonly { app: PassportApp; name: string; logo?: "codex" | "claude" }[] = [
  { app: "ChatGPT", name: "ChatGPT", logo: "codex" },
  { app: "Claude", name: "Claude", logo: "claude" },
  { app: "Gemini", name: "Gemini" },
  { app: "Other", name: "Another AI" },
];

type Part = "bring" | "open";
/** What has just been done is seen done before anything moves. */
const SEEN_MS = 1_600;

export function OtherAi({ onAnswer }: { onAnswer: (answer: SetupAnswer) => void }) {
  const phone = usePhone();
  const address = useAssistantAddress();
  const grantsOf = useAssistantGrants();
  const broughtFrom = useBrought();
  const [picked, setPicked] = useState<PassportApp | null>(null);
  const [part, setPart] = useState<Part>("bring");
  const [make, setMake] = useState(true);
  const mine = AIS.find((entry) => entry.app === picked);
  const host = address && (picked === "ChatGPT" || picked === "Claude") ? picked : null;
  const brought = Boolean(picked && broughtFrom(picked));
  const connected = Boolean(host && grantsOf(host).length);

  const finish = () => mine && onAnswer({ value: `${mine.app}:brought`, label: `Brought from ${mine.app === "Other" ? "another AI" : mine.name}`, make });
  const go = useRef(finish);
  go.current = finish;

  // Their Passport shows the steps of the part in hand, and nothing of them once this is over.
  useEffect(() => {
    setSetupScene({ passport: picked && !phone ? { app: picked, part } : null });
  }, [part, phone, picked]);
  useEffect(() => () => setSetupScene({ passport: null }), []);

  // Only what happens while they are here moves it on: one brought or connected before is there to be gone past by hand.
  const before = useRef({ picked, brought, connected });
  useEffect(() => {
    const was = before.current;
    before.current = { picked, brought, connected };
    if (was.picked !== picked) return;
    const cameIn = brought && !was.brought;
    const joined = connected && !was.connected;
    if (!cameIn && !joined) return;
    const next = !brought ? () => setPart("bring") : host && !connected ? () => setPart("open") : () => go.current();
    window.setTimeout(next, SEEN_MS);
  }, [brought, connected, host, picked]);

  const pick = (app: PassportApp) => {
    setPicked(picked === app ? null : app);
    setPart("bring");
  };
  const parts = mine
    ? [
        { id: "bring" as const, done: brought, title: brought ? `What ${mine.app === "Other" ? "it" : mine.name} knew is here` : `Bring in what ${mine.app === "Other" ? "it" : mine.name} knows about you`, about: brought ? "I'm reading it." : phone ? null : "The steps are on your Passport, beside this." },
        ...(host ? [{ id: "open" as const, done: connected, title: connected ? `${host} can open your Spectra` : `Open Spectra in ${host}`, about: connected ? null : `If you still ask ${host} things, what you do there ends up here too.` }] : []),
      ]
    : [];

  return (
    <>
      <div className="ai-pick" role="group" aria-label="The AI you use">
        {AIS.map((entry) => (
          <button key={entry.app} type="button" className="ai-pick-one" aria-pressed={picked === entry.app} onClick={() => pick(entry.app)}>
            {entry.logo ? <RuntimeLogo provider={entry.logo} size={18} /> : null}
            {entry.name}
          </button>
        ))}
      </div>
      {mine ? (
        <div className="memory" key={mine.app}>
          <ul className="memory-parts">
            {parts.map((each, index) => (
              <li key={each.id} data-now={part === each.id || undefined} data-done={each.done || undefined}>
                <button type="button" aria-expanded={part === each.id} onClick={() => setPart(each.id)}>
                  <span className="memory-part-mark" aria-hidden>
                    {each.done ? <Icon name="check" size={16} /> : index + 1}
                  </span>
                  <span>
                    <strong>{each.title}</strong>
                    {each.about ? <span>{each.about}</span> : null}
                  </span>
                </button>
                {phone && part === each.id ? <div className="memory-part-steps">{each.id === "open" && host ? <AssistantGuide only={host} /> : <MemoryGuide only={mine.app} setup />}</div> : null}
              </li>
            ))}
          </ul>
          <MakeThem checked={make} onChange={setMake} about="What you're in the middle of becomes spaces and works, ready on Home." />
        </div>
      ) : null}
      <Foot>
        {brought ? (
          <Button variant="primary" size="sm" className="setup-go" onClick={finish}>
            Continue
          </Button>
        ) : (
          // Which one they use is worth knowing even when nothing is brought: their plan is asked about later.
          <Button variant="ghost" size="sm" onClick={() => onAnswer({ value: picked ? `${picked}:later` : "", label: picked ? "Not now" : "No, just you" })}>
            {picked ? "Not now" : "No, just you"}
          </Button>
        )}
      </Foot>
    </>
  );
}
