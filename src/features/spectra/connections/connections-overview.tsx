"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { appPage } from "../app-map";
import { pressUpdate } from "../ai/program-update";
import { PROVIDER_LABEL, useAgentRuntimeStatus } from "../ai/use-agent-runtime";
import { useLastAnswer } from "../data/use-last-answer";
import { NeedsYouRow, useNeedsYou } from "../sync/needs-you";
import { SYNC_STATES } from "../sync/states";
import { useConnectedSources } from "../organization/connected-section";
import { ConnectionsAddButtons } from "./connections-frame";
import { ConnectionsMap } from "./connections-map";
import { YourConnections } from "./connections-list";
import { openConnectSheet } from "./connect-sheet-store";
import { plainFailure, reconnect, useSwitchAbility } from "./account-actions";
import { accountNode, computerNode, schoolNode, stateSentence, usedIn, type AccountOverview, type ComputerSource, type MapNode, type SchoolCard } from "./model";

/*
 * Connections › Overview (03): the map, the one sentence that says how
 * things are, Needs you (three at most, each with the button that settles
 * it) and Used in, which says what each page gets from where.
 */

type AccountIssue = { id: string; title: string; detail: string; fix: { label: string; run: () => void } };

export function ConnectionsOverview() {
  const sources = useConnectedSources();
  const overview = useLastAnswer("accounts", useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[]; more: boolean } | undefined);
  const school = useLastAnswer("school-card", useQuery(api.managebac.connectionCard, {}) as SchoolCard | null | undefined);
  const needs = useNeedsYou(3);
  const switchAbility = useSwitchAbility();
  const syncConnection = useMutation(api.cloudConnections.syncConnection);

  const accounts = useMemo(() => overview?.connections ?? [], [overview]);
  const computers = useMemo(
    () => ((sources?.sources ?? []) as Array<ComputerSource | { kind: string }>).filter((source): source is ComputerSource => source.kind === "computer"),
    [sources],
  );
  const loading = overview === undefined || sources === undefined;
  const nodes = useMemo<MapNode[]>(
    () => [...computers.map(computerNode), ...accounts.map((account) => accountNode(account)), ...(school ? [schoolNode(school)] : [])],
    [computers, accounts, school],
  );

  const issues: AccountIssue[] = accounts.flatMap((account) => {
    if (account.state !== "active")
      return [{ id: account._id, title: `${account.nickname} signed out`, detail: "Its files wait until you sign in again.", fix: { label: "Sign in again", run: () => reconnect(account.provider, account._id) } }];
    if (account.errorCode && !account.needsYou)
      return [{
        id: account._id,
        title: `Spectra couldn't reach ${account.nickname}`,
        detail: "It tries again by itself. You can try now.",
        fix: {
          label: "Try now",
          run: () => void syncConnection({ connectionId: account._id as never }).then(() => toast.success(`Syncing with ${account.nickname}.`)).catch((error) => toast.error(plainFailure(error))),
        },
      }];
    return [];
  });
  // Spectra for desktop updates Codex and Claude Code by itself; only what didn't work needs a person.
  const programs = useAgentRuntimeStatus();
  for (const provider of ["codex", "claude"] as const) {
    const update = programs?.[provider].update;
    if (update?.is !== "failed" || !update.can) continue;
    issues.push({
      id: `update-${provider}`,
      title: `${PROVIDER_LABEL[provider]} couldn't be updated${update.newest ? ` to ${update.newest}` : ""}`,
      detail: update.why ?? "Spectra tries once more by itself. You can try now.",
      fix: { label: "Try again", run: () => void pressUpdate(provider) },
    });
  }
  const fromList = needs?.entries ?? [];
  const shownIssues = issues.slice(0, 3);
  const shownEntries = fromList.slice(0, Math.max(0, 3 - shownIssues.length));
  const total = issues.length + (needs?.count ?? 0);

  return (
    <div className="cx-overview" aria-busy={loading || undefined}>
      <div className="cx-overview-head">
        <p className="cx-sentence" role="status" data-line={nodes.find((node) => node.line !== "synced" && node.line !== "unused")?.line ?? "synced"}>
          {loading ? " " : stateSentence(nodes)}
        </p>
        <ConnectionsAddButtons />
      </div>
      {loading ? (
        <div className="cx-map cx-map--ghost" data-life-ghost aria-hidden />
      ) : (
        <ConnectionsMap
          nodes={nodes}
          onSwitchOn={(node, ability) => {
            const account = accounts.find((entry) => entry._id === node.connectionId);
            if (account) void switchAbility(account, ability, true);
          }}
        />
      )}

      {total ? (
        <section className="cx-needs" aria-labelledby="cx-needs-title" data-spectra-section="needs-you">
          <div className="cx-section-head">
            <h2 id="cx-needs-title" className="cx-heading">
              Needs you
            </h2>
            {total > 3 ? (
              <Link href="/connections/activity" className="cx-link">
                See all {needs?.more ? `${total}+` : total}
              </Link>
            ) : null}
          </div>
          <ul className="cx-needs-list">
            {shownIssues.map((issue) => (
              <IssueRow key={issue.id} issue={issue} />
            ))}
            {shownEntries.map((entry) => (
              <NeedsYouRow key={entry.id} entry={entry} className="cx-needs-row" />
            ))}
          </ul>
        </section>
      ) : null}

      {loading ? null : <YourConnections computers={computers} accounts={accounts} school={school} />}

      <UsedIn accounts={accounts} computers={computers} />
    </div>
  );
}

function IssueRow({ issue }: { issue: AccountIssue }) {
  const [busy, setBusy] = useState(false);
  return (
    <li className="cx-needs-row cx-issue">
      <Icon name="unlinked" size={18} accent={SYNC_STATES["no-access"].accent} className="mt-px shrink-0 text-[var(--text-secondary)]" />
      <div className="min-w-0 flex-1">
        <p className="cx-issue-title">{issue.title}</p>
        <p className="cx-issue-detail">{issue.detail}</p>
      </div>
      <Button
        disabled={busy}
        onClick={() => {
          setBusy(true);
          issue.fix.run();
          window.setTimeout(() => setBusy(false), 1500);
        }}
      >
        {busy ? <Icon name="working" animate /> : null}
        {issue.fix.label}
      </Button>
    </li>
  );
}

function UsedIn({ accounts, computers }: { accounts: AccountOverview[]; computers: ComputerSource[] }) {
  const hrefs = {
    library: appPage("library")?.route ?? "/library",
    calendar: appPage("calendar")?.route,
    mail: appPage("mail")?.route,
    tasks: appPage("tasks")?.route,
  };
  const tiles = usedIn(accounts, computers, hrefs);
  return (
    <section className="cx-used" aria-labelledby="cx-used-title" data-spectra-section="used-in">
      <h2 id="cx-used-title" className="cx-heading">
        Used in
      </h2>
      <ul className="cx-used-grid">
        {tiles.map((tile) => {
          const body = (
            <>
              <span className="cx-used-top">
                <Icon name={tile.glyph} size={18} />
                <span className="cx-used-title">{tile.title}</span>
                <span className="cx-used-feeds" aria-hidden>
                  {tile.feeds.slice(0, 5).map((feed) => (
                    <span key={feed.id} className="cx-used-feed" style={{ "--cx-tint": feed.tint } as CSSProperties} title={feed.name}>
                      <Icon name={feed.glyph} size={16} />
                    </span>
                  ))}
                </span>
              </span>
              <span className="cx-used-line">{tile.line}</span>
            </>
          );
          return (
            <li key={tile.id} className="cx-used-tile" data-empty={tile.feeds.length ? undefined : ""}>
              {tile.href && tile.feeds.length ? (
                <Link href={tile.href} className="cx-used-card">
                  {body}
                </Link>
              ) : tile.id === "library" ? (
                <button type="button" className="cx-used-card" onClick={() => openConnectSheet({ ticked: ["files"] })}>
                  {body}
                </button>
              ) : (
                <div className="cx-used-card" aria-disabled={tile.feeds.length ? undefined : true}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
