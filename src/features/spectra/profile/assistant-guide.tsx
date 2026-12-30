"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RuntimeLogo } from "../ai/runtime-logo";
import { AssistantSteps, HOSTS, useAssistantAddress, useAssistantGrants, type AssistantName } from "../connections/assistant-connection";
import { GuidePick, GuideSteps } from "./guide-steps";

/*
 * Spectra opened from ChatGPT or Claude (docs/MCP.md), one step at a time:
 * choose which, add Spectra on their page, and see here that it worked. The
 * presses made there are said by connections/assistant-connection.tsx, so the
 * Connections page and this never differ.
 */

/** Whether ChatGPT and Claude can open Spectra for this person at all. */
export const useAssistantOffered = () => useAssistantAddress() !== null;

export function AssistantGuide({ only }: { /** One of them, already picked. */ only?: AssistantName }) {
  const address = useAssistantAddress();
  const grantsOf = useAssistantGrants();
  const [chosen, setChosen] = useState<AssistantName | null>(only ?? null);
  const [opened, setOpened] = useState(false);
  const name = only ?? chosen;
  const host = HOSTS.find((entry) => entry.name === name);
  const other = HOSTS.find((entry) => entry.name !== name && !grantsOf(entry.name).length);
  if (!address) return null;
  const connected = host ? grantsOf(host.name).length > 0 : false;
  const at = !host ? 0 : connected ? 2 : 1;
  const pick = (next: AssistantName | null) => {
    setOpened(false);
    setChosen(next);
  };
  const steps = [
    ...(only ? [] : [{
      key: "which",
      title: "Choose which one",
      done: host ? `In ${host.name}` : undefined,
      onChange: () => pick(null),
      body: <GuidePick label="Where to open Spectra" options={HOSTS.map((entry) => ({ value: entry.name, label: entry.name, mark: <RuntimeLogo provider={entry.logo} size={18} />, ...(grantsOf(entry.name).length ? { note: "Connected" } : {}) }))} onPick={pick} />,
    }]),
    {
      key: "add",
      title: host ? `Do this on ${host.name}’s page` : "Add Spectra there",
      done: "Spectra added",
      body: host ? (
        <>
          <div
            className="guide-host"
            onClickCapture={(event) => {
              if ((event.target as HTMLElement).closest("a.cx-host-add")) setOpened(true);
            }}
          >
            <AssistantSteps host={host} address={address} />
          </div>
          {host.name === "ChatGPT" ? <p className="passport-hint">It has to be ChatGPT in a browser, and some ChatGPT plans don’t offer it.</p> : null}
          {opened ? <p role="status">Waiting for {host.name}. This page notices by itself.</p> : null}
        </>
      ) : null,
    },
    {
      key: "connected",
      title: `Ask ${host?.name ?? "it"} about your work`,
      body: host ? (
        <>
          <p role="status">{host.name} can open your Spectra. What you do there is here when you come back.</p>
          <ul className="cx-host-after">
            {host.after.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {!only && other ? (
            <div className="guide-row">
              <Button size="sm" variant="secondary" onClick={() => pick(other.name)}>
                Connect {other.name} too
              </Button>
            </div>
          ) : null}
        </>
      ) : null,
    },
  ];
  return <GuideSteps label="Opening Spectra from ChatGPT or Claude" steps={steps} at={only ? at - 1 : at} />;
}
