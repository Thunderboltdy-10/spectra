"use client";

import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { CopyButton } from "../components/copy-button";

/*
 * ChatGPT and Claude (03, docs/MCP.md): Spectra opens inside them, so they
 * are connected from their side. Spectra gives its address and the few
 * presses it takes there, notices when it worked, and can end it again.
 */

export type AssistantName = "ChatGPT" | "Claude";

type Host = {
  name: AssistantName;
  logo: "codex" | "claude";
  /** Where their own page for adding one is. */
  page: string;
  steps: readonly string[];
  /** Worth doing once it is connected. */
  after: readonly string[];
};

export const HOSTS: readonly Host[] = [
  {
    name: "ChatGPT",
    logo: "codex",
    page: "https://chatgpt.com/plugins",
    steps: ["Press Add, then Add custom MCP server.", "Name it Spectra, paste the address and create it.", "Install it, then press Connect. Spectra asks what it may do."],
    after: ["Pin Spectra in ChatGPT's sidebar, so it opens in one press.", "In ChatGPT's settings for Spectra, let it do low-risk actions without asking."],
  },
  {
    name: "Claude",
    logo: "claude",
    page: "https://claude.ai/customize/connectors",
    steps: ["Press Add, then Custom, then Web.", "Name it Spectra and paste the address.", "Press Connect. Spectra asks what it may do."],
    after: ["Pin Spectra on Claude's Artifacts page, so it opens in one press.", "When Claude asks to use Spectra, choose Always allow."],
  },
];

type Grant = { grantId: Id<"assistantGrants">; assistantName: string; canEdit: boolean; createdAt: number; expiresAt: number };

let asked: Promise<string | null> | null = null;
/** The address ChatGPT and Claude are given. Null where Spectra isn't offered to them, and nothing about them shows. */
export function useAssistantAddress() {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    asked ??= fetch("/api/spectra/assistants")
      .then((response) => (response.ok ? (response.json() as Promise<{ address?: string | null }>) : null))
      .then((body) => body?.address ?? null)
      .catch(() => {
        asked = null;
        return null;
      });
    void asked.then((found) => current && setAddress(found));
    return () => {
      current = false;
    };
  }, []);
  return address;
}

/** The connections each of them has now, newest first. */
export function useAssistantGrants() {
  const grants = useQuery(api.assistantGrants.list, useAuthedArgs({})) as Grant[] | undefined;
  return (name: AssistantName) => (Array.isArray(grants) ? grants : []).filter((grant) => grant.assistantName === name);
}

/** What to do there, with the address already copied. */
export function AssistantSteps({ host, address }: { host: Host; address: string }) {
  const [opened, setOpened] = useState(false);
  return (
    <div className="cx-host-steps">
      <Button
        variant={opened ? "secondary" : "primary"}
        size="sm"
        onClick={() => {
          // Opened first: a browser only allows a new tab while the press is still going.
          window.open(host.page, "_blank", "noopener,noreferrer");
          void navigator.clipboard.writeText(address).catch(() => toast.message("Copy the address below, then paste it there."));
          setOpened(true);
        }}
      >
        Copy the address and open {host.name}
        <Icon name="external" size={14} />
      </Button>
      <p className="cx-host-address">
        <span>{address}</span>
        <CopyButton text={() => address} label="Copy the address" />
      </p>
      <ol>
        {host.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );
}

const day = (at: number) => new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(at);

/** The row, opened: how to connect it, or what is connected and how to end it. */
export function AssistantSettings({ host, address, grants }: { host: Host; address: string; grants: Grant[] }) {
  const revoke = useMutation(api.assistantGrants.revoke);
  const [ending, setEnding] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const end = async (grant: Grant) => {
    setEnding(grant.grantId);
    try {
      await revoke({ grantId: grant.grantId });
      toast.message(`${host.name} can't open Spectra any more.`);
    } catch {
      toast.error("That didn't work. Try again.");
    }
    setEnding(null);
  };
  if (!grants.length)
    return (
      <div className="cx-row-body">
        <AssistantSteps host={host} address={address} />
      </div>
    );
  return (
    <div className="cx-row-body">
      <ul className="cx-host-grants">
        {grants.map((grant) => (
          <li key={grant.grantId}>
            <span className="min-w-0 flex-1">
              {grant.canEdit ? "Can read and make changes" : "Can only read"}, connected {day(grant.createdAt)}
            </span>
            <Button variant="ghost" size="sm" className="cx-row-disconnect" disabled={ending === grant.grantId} onClick={() => void end(grant)}>
              Disconnect
            </Button>
          </li>
        ))}
      </ul>
      <ul className="cx-host-after">
        {host.after.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {again ? (
        <AssistantSteps host={host} address={address} />
      ) : (
        <div className="cx-row-foot">
          <button type="button" className="cx-link" onClick={() => setAgain(true)}>
            Connect another account
          </button>
        </div>
      )}
    </div>
  );
}
