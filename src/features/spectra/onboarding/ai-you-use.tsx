"use client";

import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { Button } from "@/components/ui/button";
import type { PassportApp } from "../../../../shared/passport/prompts";
import { RuntimeLogo } from "../ai/runtime-logo";
import { SubscriptionSetup } from "../ai/provider-setup";
import { useAgentRuntime } from "../ai/use-agent-runtime";
import { AssistantSteps, HOSTS, useAssistantGrants } from "../connections/assistant-connection";
import { PassportImport, useBrought } from "../profile/passport-import";

/*
 * Setup's one page about the AI someone already uses (08), also on the landing
 * pages: they pick it, it stands across from Spectra, and the ways the two
 * help each other come one at a time, easiest first. Spectra opens inside it,
 * what it knows comes over, and its plan runs Spectra's own chats. A way that
 * is done or passed by folds to a line, and the next one opens under it.
 */

const YOURS: readonly { app: PassportApp; name: string; logo?: "codex" | "claude" }[] = [
  { app: "ChatGPT", name: "ChatGPT", logo: "codex" },
  { app: "Claude", name: "Claude", logo: "claude" },
  { app: "Other", name: "Another AI" },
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
  /** One they opened again, and those they passed by. */
  const [again, setAgain] = useState<string | null>(null);
  const [passed, setPassed] = useState<readonly string[]>([]);
  const mine = YOURS.find((entry) => entry.app === picked);
  const host = HOSTS.find((entry) => entry.name === picked);
  const name = mine?.logo ? mine.name : "it";
  const connected = host ? grantsOf(host.name).length > 0 : false;
  const brought = picked ? broughtFrom(picked) : null;
  const planOn = Boolean(plan?.ready && mine?.logo && status?.[mine.logo]?.state === "ready");

  const ways: WayOf[] = !mine
    ? []
    : [
        ...(host && address
          ? [{
              key: "open",
              glyph: "sidePanel" as const,
              title: `Open Spectra in ${name}`,
              about: "Your Library, calendar and tasks beside your chats there. Nothing to install.",
              done: connected ? "Connected" : null,
              body: connected ? (
                <ul className="cx-host-after">
                  {host.after.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : (
                <AssistantSteps host={host} address={address} />
              ),
            }]
          : []),
        {
          key: "bring",
          glyph: "download" as const,
          title: `Bring over what ${name} knows about you`,
          about: "So Spectra already knows you. Copy one message there, and paste its answer here.",
          done: brought === "reading" ? "Reading it now" : brought ? "Brought" : null,
          body: <PassportImport setup only={mine.app} />,
        },
        ...(plan && mine.logo
          ? [{
              key: "plan",
              glyph: "devices" as const,
              title: `Use your ${name} plan in Spectra`,
              about: "Spectra's own chats run on the plan you already pay for. Needs Spectra for desktop.",
              done: planOn ? "On" : null,
              body: plan.ready ? (
                <SubscriptionSetup compact />
              ) : (
                <Button variant="secondary" size="sm" onClick={plan.onSetUp}>
                  Set up Spectra for desktop
                </Button>
              ),
            }]
          : []),
      ];
  const over = (way: WayOf) => Boolean(way.done) || passed.includes(way.key);
  const current = ways.findIndex((way) => !over(way));
  const shown = current < 0 ? ways : ways.slice(0, current + 1);
  const next = current < 0 ? undefined : ways[current + 1];

  return (
    <>
      <div className="ai-pick" role="group" aria-label="The AI you use">
        {YOURS.map((entry) => (
          <button
            key={entry.app}
            type="button"
            className="ai-pick-one"
            aria-pressed={picked === entry.app}
            onClick={() => {
              setAgain(null);
              setPassed([]);
              onPick(picked === entry.app ? null : entry.app);
            }}
          >
            {entry.logo ? <RuntimeLogo provider={entry.logo} size={18} /> : <Icon name="agent" size={18} />}
            {entry.name}
          </button>
        ))}
      </div>
      {mine ? (
        <div className="ai-ways" key={mine.app}>
          <div className="ai-link" data-on={connected || undefined} aria-hidden>
            <span className="ai-link-end">{mine.logo ? <RuntimeLogo provider={mine.logo} size={40} /> : <Icon name="agent" size={40} />}</span>
            <span className="ai-link-beam">
              <i />
              <Icon name="check" size={15} />
            </span>
            <span className="ai-link-end">
              <PrismLoader size={52} optics={connected ? "completed" : "dormant"} />
            </span>
          </div>
          <ul>
            {shown.map(({ key, ...way }, index) => {
              const open = again === key || (index === current && again === null);
              return <Way key={key} {...way} open={open} onToggle={() => setAgain(open ? "" : key)} />;
            })}
          </ul>
          {next ? (
            <button
              type="button"
              className="ai-next"
              onClick={() => {
                setAgain(null);
                setPassed((was) => [...was, ways[current]!.key]);
              }}
            >
              <span>
                Then <strong>{next.title.replace(/^./, (letter) => letter.toLowerCase())}</strong>
              </span>
              <Icon name="chevronDown" size={16} />
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

type WayOf = { key: string; glyph: IconName; title: string; about: string; done: string | null; body: ReactNode };

/** One way: a line, and once it is open what it is and what to press. */
function Way({ glyph, title, about, done, open, onToggle, body }: Omit<WayOf, "key"> & { open: boolean; onToggle: () => void }) {
  return (
    <li className="setup-way">
      <button type="button" className="setup-way-row" aria-expanded={open} onClick={onToggle}>
        <Icon name={glyph} size={20} />
        <span className="setup-way-words">
          <span className="setup-way-title">{title}</span>
          {open ? <span>{about}</span> : null}
        </span>
        {done ? (
          <span className="setup-way-done">
            <Icon name="check" size={13} />
            {done}
          </span>
        ) : null}
        <Icon name="chevronDown" size={16} className="setup-way-more" />
      </button>
      {open ? <div className="setup-way-body">{body}</div> : null}
    </li>
  );
}
