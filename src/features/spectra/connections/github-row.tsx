"use client";

import { useMutation } from "convex/react";
import { useState, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { ConnectGitHub } from "../code/projects/github/connect-github";
import { CHOOSE_REPOSITORIES, useGitHub } from "../code/projects/github/use-github";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSideQuery } from "../data/use-kept-query";
import { Acts, State } from "./list-parts";
import { GlyphTile } from "./parts";

/*
 * GitHub on the Connections page. It brings no files into the Library: it is
 * what code projects are kept on, sent to and checked with (12-code.md).
 */

export function GitHubRow({ index, open, onToggle }: { index: number; open: boolean; onToggle: () => void }) {
  const { account } = useGitHub();
  const [connecting, setConnecting] = useState(false);
  if (account === undefined) return null;
  const line = !account ? "unused" : account.ended ? "no-access" : "synced";
  const shown = open && Boolean(account);
  return (
    <li className="cx-list-item" data-open={shown || undefined} data-line={line} style={{ "--cx-tint": "var(--text-primary)", "--cx-i": index } as CSSProperties}>
      <div className="cx-list-row cx-list-head">
        <button type="button" className="cx-list-toggle" aria-expanded={account ? shown : undefined} aria-controls="cx-row-github" onClick={() => (account ? onToggle() : setConnecting(true))}>
          <GlyphTile glyph="github" tint="var(--text-primary)" size={36} />
          <span className="min-w-0 flex-1">
            <span className="cx-list-name">{account ? account.login : "GitHub"}</span>
            <span className="cx-list-detail">{account ? "GitHub: repositories, pull requests, checks and issues" : "Repositories for your code projects, sent and checked for you"}</span>
          </span>
        </button>
        <Acts act={account && !account.ended ? null : <Button variant="secondary" size="sm" onClick={() => setConnecting(true)}>{account ? "Connect again" : "Connect"}</Button>} />
        <State line={line} word={!account ? "Not connected" : account.ended ? "Signed out" : "Connected"} />
        {account ? <Icon name="chevronDown" size={16} className="cx-list-chevron" aria-hidden /> : <span className="cx-list-chevron-room" aria-hidden />}
      </div>
      {shown ? <div id="cx-row-github"><GitHubSettings onGone={onToggle} /></div> : null}
      {connecting ? <ConnectGitHub onClose={() => setConnecting(false)} /> : null}
    </li>
  );
}

function GitHubSettings({ onGone }: { onGone: () => void }) {
  const settings = useSideQuery(api.github.attribution, useAuthedArgs({}));
  const setAttribution = useMutation(api.github.setAttribution);
  const disconnect = useMutation(api.github.disconnect);
  const [ending, setEnding] = useState(false);
  const end = async () => {
    setEnding(true);
    try {
      await disconnect({});
      toast.message("GitHub is disconnected. Your projects and repositories stay as they are.");
      onGone();
    } catch {
      toast.error("That didn’t work. Try again.");
    }
    setEnding(false);
  };
  return (
    <div className="cx-row-body cx-github">
      <div className="cx-github-line">
        <span>
          Repositories
          <small>Spectra reaches only the ones you choose at GitHub.</small>
        </span>
        <Button asChild size="sm"><a href={CHOOSE_REPOSITORIES} target="_blank" rel="noreferrer">Choose repositories<Icon name="external" size={14} /></a></Button>
      </div>
      <label className="cx-github-line">
        <span>
          Name Spectra in commits and pull requests
          <small>You stay the author. Spectra is named beside you, and a pull request ends with “Coded in Spectra”. Each project can have its own setting.</small>
        </span>
        <Switch checked={settings?.everywhere ?? true} disabled={!settings} onCheckedChange={(on) => void setAttribution({ on }).catch(() => toast.error("That couldn’t be changed. Try again."))} />
      </label>
      <div className="cx-row-foot">
        <p className="cx-github-note">
          Disconnecting deletes the key Spectra holds. To take the app off your account too, open{" "}
          <a className="cx-link" href="https://github.com/settings/apps/authorizations" target="_blank" rel="noreferrer">GitHub’s settings</a>.
        </p>
        <Button variant="ghost" size="sm" className="cx-row-disconnect" disabled={ending} onClick={() => void end()}>Disconnect</Button>
      </div>
    </div>
  );
}
