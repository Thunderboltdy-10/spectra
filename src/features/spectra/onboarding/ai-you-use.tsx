"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { PassportApp } from "../../../../shared/passport/prompts";
import { RuntimeLogo } from "../ai/runtime-logo";
import { SubscriptionSetup } from "../ai/provider-setup";
import { useAgentRuntime } from "../ai/use-agent-runtime";
import { AssistantSteps, HOSTS, useAssistantGrants } from "../connections/assistant-connection";
import { PassportImport, useBrought } from "../profile/passport-import";

/*
 * Setup's one page about the AI someone already uses (08): they pick it, and
 * see every way it and Spectra help each other, easiest first. Spectra opens
 * inside it, what it knows comes over, and its plan runs Spectra's own chats.
 * The first is for when they are there, the last for when they are here, so
 * nobody has to choose between them.
 */

const YOURS: readonly { app: PassportApp; name: string; logo?: "codex" | "claude"; hint?: string }[] = [
  { app: "ChatGPT", name: "ChatGPT", logo: "codex" },
  { app: "Claude", name: "Claude", logo: "claude" },
  { app: "Other", name: "Another AI", hint: "Gemini, Copilot" },
];

export type PlanWay = { /** Spectra for desktop is on this computer already. */ ready: boolean; onSetUp: () => void };

export function AiYouUse({
  address,
  plan,
  picked,
  onPick,
}: {
  /** Where ChatGPT and Claude find Spectra. Null where it isn't offered to them. */
  address: string | null;
  /** Null on a computer Spectra for desktop isn't made for. */
  plan: PlanWay | null;
  picked: PassportApp | null;
  onPick: (app: PassportApp | null) => void;
}) {
  const grantsOf = useAssistantGrants();
  const broughtFrom = useBrought();
  const { status } = useAgentRuntime();
  const [open, setOpen] = useState<string | null>(null);
  const mine = YOURS.find((entry) => entry.app === picked);
  const host = HOSTS.find((entry) => entry.name === picked);
  const name = mine?.logo ? mine.name : "it";
  const connected = host ? grantsOf(host.name).length > 0 : false;
  const brought = picked ? broughtFrom(picked) : null;
  const planOn = Boolean(plan?.ready && mine?.logo && status?.[mine.logo]?.state === "ready");

  const way = (key: string, row: Omit<Parameters<typeof Way>[0], "open" | "onToggle">) => (
    <Way key={key} {...row} open={open === key} onToggle={() => setOpen(open === key ? null : key)} />
  );

  return (
    <>
      <ul className="setup-accounts setup-ais">
        {YOURS.map((entry, at) => (
          <li key={entry.app} style={{ "--tile-i": at } as CSSProperties}>
            <button
              type="button"
              className="setup-account"
              aria-expanded={picked === entry.app}
              onClick={() => {
                setOpen(null);
                onPick(picked === entry.app ? null : entry.app);
              }}
            >
              <span className="setup-account-glyph" aria-hidden>
                {entry.logo ? <RuntimeLogo provider={entry.logo} size={24} /> : <Icon name="agent" size={24} />}
              </span>
              <span className="setup-account-name">{entry.name}</span>
              {entry.hint ? <span className="setup-ai-hint">{entry.hint}</span> : null}
            </button>
          </li>
        ))}
      </ul>
      {mine ? (
        <ul className="setup-ways" key={mine.app}>
          {host && address
            ? way("open", {
                glyph: "sidePanel",
                title: `Open Spectra in ${name}`,
                about: `Your Library, calendar and tasks beside your chats there. Nothing to install.`,
                done: connected ? "Connected" : null,
                children: connected ? (
                  <ul className="cx-host-after">
                    {host.after.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <AssistantSteps host={host} address={address} />
                ),
              })
            : null}
          {way("bring", {
            glyph: "download",
            title: `Bring over what ${name} knows about you`,
            about: "So Spectra already knows you. Copy one message there, and paste its answer here.",
            done: brought === "reading" ? "Reading it now" : brought ? "Brought" : null,
            children: <PassportImport setup only={mine.app} />,
          })}
          {plan && mine.logo
            ? way("plan", {
                glyph: "devices",
                title: `Use your ${name} plan in Spectra`,
                about: "Spectra's own chats run on the plan you already pay for. Needs Spectra for desktop.",
                done: planOn ? "On" : null,
                children: plan.ready ? (
                  <SubscriptionSetup compact />
                ) : (
                  <Button variant="secondary" size="sm" onClick={plan.onSetUp}>
                    Set up Spectra for desktop
                  </Button>
                ),
              })
            : null}
        </ul>
      ) : null}
    </>
  );
}

/** One way, as a row: what it is, whether it is done, and what to do once it is pressed. */
function Way({ glyph, title, about, done, open, onToggle, children }: { glyph: IconName; title: string; about: string; done: string | null; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <li className="setup-way">
      <button type="button" className="setup-way-row" aria-expanded={open} onClick={onToggle}>
        <Icon name={glyph} size={20} />
        <span className="setup-way-words">
          <span className="setup-way-title">{title}</span>
          <span>{about}</span>
        </span>
        {done ? (
          <span className="setup-way-done">
            <Icon name="check" size={13} />
            {done}
          </span>
        ) : null}
        <Icon name="chevronDown" size={16} className="setup-way-more" />
      </button>
      {open ? <div className="setup-way-body">{children}</div> : null}
    </li>
  );
}
