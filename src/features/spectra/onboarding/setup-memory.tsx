"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { EVERYTHING_PROMPT, looksLikePassport, passportApp, passportBody, passportMessage, type PassportApp } from "../../../../shared/passport/prompts";
import { RuntimeLogo } from "../ai/runtime-logo";
import { AssistantSteps, HOSTS, useAssistantAddress, useAssistantGrants } from "../connections/assistant-connection";
import { startPassportRead } from "../data/api";
import { spectraBus } from "../events";
import { useBrought } from "../profile/passport-import";
import { Foot, MakeThem } from "./setup-answers";
import type { SetupAnswer } from "./setup-script";

/*
 * What another AI knows, brought in Setup (08): one press copies the question
 * and opens it there, and the box for its answer is in view from the start. A
 * pasted answer is read at once, out of sight. Opening Spectra from there
 * comes after, as the smaller thing it is: a way in for whoever is there
 * already, not a place to stay.
 */

const AIS: readonly { app: PassportApp; name: string; logo?: "codex" | "claude"; opens?: string }[] = [
  { app: "ChatGPT", name: "ChatGPT", logo: "codex", opens: "https://chatgpt.com/" },
  { app: "Claude", name: "Claude", logo: "claude", opens: "https://claude.ai/new" },
  { app: "Gemini", name: "Gemini", opens: "https://gemini.google.com/app" },
  { app: "Other", name: "Another AI" },
];

const TOLD = "spectra.setup.told.v1";
/** What was pasted, for the look through everything at Setup's end; it stays in this tab. */
export const setupTold = () => window.sessionStorage.getItem(TOLD) ?? "";
const LOOKED = "spectra.setup.looked.v1";
/** What the look has been through in this tab: a reload doesn't go through the same again. */
export const setupLooked = () => window.sessionStorage.getItem(LOOKED);
export const keepLooked = (what: string) => window.sessionStorage.setItem(LOOKED, what);
export const forgetTold = () => [TOLD, LOOKED].forEach((key) => window.sessionStorage.removeItem(key));

export function OtherAi({ onAnswer }: { onAnswer: (answer: SetupAnswer) => void }) {
  const [picked, setPicked] = useState<PassportApp | null>(null);
  const [make, setMake] = useState(true);
  const [sent, setSent] = useState(false);
  const broughtFrom = useBrought();
  const mine = AIS.find((entry) => entry.app === picked);
  const brought = sent || Boolean(picked && broughtFrom(picked));
  return (
    <>
      <div className="ai-pick" role="group" aria-label="The AI you use">
        {AIS.map((entry) => (
          <button key={entry.app} type="button" className="ai-pick-one" aria-pressed={picked === entry.app} onClick={() => setPicked(picked === entry.app ? null : entry.app)}>
            {entry.logo ? <RuntimeLogo provider={entry.logo} size={18} /> : null}
            {entry.name}
          </button>
        ))}
      </div>
      {mine ? (
        <div className="memory" key={mine.app}>
          {brought ? (
            <p className="setup-joined" role="status">
              <Icon name="done" size={18} />
              {mine.app === "Other" ? "It's" : `What ${mine.name} knew is`} here. I&apos;m reading it.
            </p>
          ) : (
            <Bring ai={mine} onBrought={() => setSent(true)} />
          )}
          <MakeThem checked={make} onChange={setMake} about="What you're in the middle of becomes workspaces and works, ready on Home." />
          {brought ? <OpenThere name={mine.name} /> : null}
        </div>
      ) : null}
      <Foot>
        {brought && mine ? (
          <Button variant="primary" size="sm" className="setup-go" onClick={() => onAnswer({ value: `${mine.app}:brought`, label: `Brought from ${mine.app === "Other" ? "another AI" : mine.name}`, make })}>
            Carry on
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => onAnswer({ value: "", label: picked ? "Not now" : "No, just you" })}>
            {picked ? "Not now" : "No, just you"}
          </Button>
        )}
      </Foot>
    </>
  );
}

function Bring({ ai, onBrought }: { ai: (typeof AIS)[number]; onBrought: () => void }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const name = ai.app === "Other" ? "your AI" : ai.name;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(EVERYTHING_PROMPT);
      setCopied(true);
    } catch {
      setShown(true);
      toast.error("Your browser blocked copying. Select the message below and copy it.");
    }
  };
  const bring = async (answer: string) => {
    if (sending || !answer.trim()) return;
    setSending(true);
    const body = passportBody(answer.trim());
    const from = passportApp(body, ai.app);
    try {
      await startPassportRead({ kind: "everything", app: from, message: passportMessage("everything", from, {}), file: { name: `Passport from ${from}.txt`, text: body } });
      window.sessionStorage.setItem(TOLD, body.slice(0, 40_000));
      spectraBus.emit("memory.changed", {});
      onBrought();
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "I couldn't start reading it. Try again in a moment.");
    } finally {
      setSending(false);
    }
  };

  return (
    <ol className="memory-steps">
      <li data-done={copied || undefined}>
        <p>
          <strong>Ask {name} what it knows about you.</strong> Copy my question, and paste it into a new chat there.
        </p>
        <span className="memory-row">
          <Button variant="primary" size="sm" className="setup-go" onClick={() => void copy()}>
            <Icon name={copied ? "check" : "copy"} size={15} />
            {copied ? "Copied" : "Copy it"}
          </Button>
          {ai.opens ? (
            <Button asChild variant="ghost" size="sm">
              <a href={ai.opens} target="_blank" rel="noopener noreferrer">
                Open {ai.name}
                <Icon name="external" size={14} />
              </a>
            </Button>
          ) : null}
          <button type="button" className="memory-see" aria-expanded={shown} onClick={() => setShown((open) => !open)}>
            {shown ? "Hide it" : "Read it first"}
          </button>
        </span>
        {shown ? <pre tabIndex={0} aria-label="The question">{EVERYTHING_PROMPT}</pre> : null}
      </li>
      <li>
        <p>
          <strong>Paste its answer here.</strong> It comes as one block, with a copy button of its own.
        </p>
        <div className="memory-box" data-waiting={(copied && !text) || undefined}>
          <textarea
            value={text}
            rows={text ? 7 : 3}
            placeholder={`Paste ${ai.app === "Other" ? "the" : `${ai.name}'s`} answer`}
            aria-label={`The answer from ${name}`}
            disabled={sending}
            onChange={(event) => setText(event.target.value)}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text/plain");
              // The whole answer in one go: nothing more to press.
              if (!text.trim() && looksLikePassport(pasted) && pasted.length > 400) {
                event.preventDefault();
                setText(pasted);
                void bring(pasted);
              }
            }}
          />
          {text.trim() ? (
            <Button variant="primary" size="sm" className="setup-go" disabled={sending} onClick={() => void bring(text)}>
              {sending ? "Bringing it" : "Bring it in"}
            </Button>
          ) : null}
        </div>
        {text.trim() && !looksLikePassport(text) ? <p className="memory-note">This doesn&apos;t look like the answer to my question, but I can still read it.</p> : null}
      </li>
    </ol>
  );
}

/** Spectra, opened from the AI they came from or still use. */
function OpenThere({ name }: { name: string }) {
  const address = useAssistantAddress();
  const grantsOf = useAssistantGrants();
  const [open, setOpen] = useState(false);
  const host = HOSTS.find((entry) => entry.name === name);
  if (!host || !address) return null;
  const connected = grantsOf(host.name).length > 0;
  return (
    <div className="memory-there">
      <p>
        {connected ? (
          <>
            <strong>{name} can open your Spectra.</strong> Whatever you do there is here when you come back.
          </>
        ) : (
          <>
            <strong>Still asking {name} things now and then?</strong> Let it open your Spectra, so what you do there ends up here with the rest.
          </>
        )}
      </p>
      {connected ? null : open ? (
        <AssistantSteps host={host} address={address} />
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
          Show me how
        </Button>
      )}
    </div>
  );
}
