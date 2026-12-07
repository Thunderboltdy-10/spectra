"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { PROVIDER_NAME } from "../connectors/cloud-links";
import { plainFailure, reconnect } from "./account-actions";
import { plural, type AccountOverview } from "./model";

/*
 * An opened account in "Your connections" (03): what needs you there, each
 * with its fix in place, then what syncs through it as a short tree, the way
 * the drive has it (a synced folder inside another sits under it; the Library
 * keeps it where the person put it). Folders switched to another account stay
 * listed for 180 days with Switch back. docs/connectors/README.md, "When an
 * account goes away", says what each case means.
 */

type Details = NonNullable<ReturnType<typeof useDetails>>;
type SourceRow = Details["sources"][number];
type Issue = Details["issues"][number];

function useDetails(connectionId: string) {
  return useQuery(api.connectionDetails.forConnection, { connectionId: connectionId as Id<"cloudConnections"> });
}

const STATE: Record<SourceRow["state"], { word: string; tone: "good" | "busy" | "warn" | "quiet" }> = {
  synced: { word: "In sync", tone: "good" },
  adding: { word: "Adding", tone: "busy" },
  stopped: { word: "Stopped", tone: "warn" },
  waiting: { word: "Waiting", tone: "quiet" },
  paused: { word: "Paused", tone: "quiet" },
  off: { word: "Files off", tone: "quiet" },
};

export function AccountDetails({ account }: { account: AccountOverview }) {
  const details = useDetails(account._id);
  if (!details) return null;
  const { issues, sources, former } = details;
  if (!issues.length && !sources.length && !former.length) return null;
  return (
    <>
      {issues.length ? <Issues account={account} issues={issues} /> : null}
      {sources.length || former.length ? <Syncs account={account} sources={sources} former={former} linked={details.linked} /> : null}
    </>
  );
}

/* ------------------------------------------------------------ needs you */

function Issues({ account, issues }: { account: AccountOverview; issues: Issue[] }) {
  return (
    <section className="cx-here" aria-label={`Needs you in ${account.nickname}`}>
      <h4 className="cx-here-head">
        <span className="cx-here-dot" aria-hidden />
        Needs you
      </h4>
      <ul className="cx-here-list">
        {issues.map((issue) => (
          <IssueRow key={issue.key} account={account} issue={issue} />
        ))}
      </ul>
    </section>
  );
}

function IssueRow({ account, issue }: { account: AccountOverview; issue: Issue }) {
  const router = useRouter();
  const [working, setWorking] = useState<string | null>(null);
  const retryWalk = useMutation(api.connectionDetails.retryWalk);
  const keepLost = useMutation(api.connectionDetails.keepLostInSpectra);
  const keepFolder = useMutation(api.sourceMounts.keepInSpectra);
  const syncNow = useMutation(api.cloudConnections.syncNow);
  const restore = useMutation(api.sourceDeletes.restore);
  const run = (key: string, task: () => Promise<unknown>, done: string) => {
    setWorking(key);
    void task()
      .then(() => toast.success(done))
      .catch((error) => toast.error(plainFailure(error)))
      .finally(() => setWorking(null));
  };
  const open = issue.workId ? () => router.push(`/library/${encodeURIComponent(issue.workId!)}`) : null;
  const fixes: Array<{ key: string; label: string; strong?: boolean; go: () => void }> = [];
  if (issue.kind === "lost-access") {
    fixes.push({ key: "signin", label: "Sign in again", strong: true, go: () => reconnect(account.provider, account._id) });
    fixes.push({
      key: "keep", label: "Keep in Spectra",
      go: () => run("keep", () => keepLost({ connectionId: account._id as Id<"cloudConnections"> }), "Kept in Spectra. They no longer sync."),
    });
  } else if (issue.kind === "walk-stopped" && issue.sourceMountId) {
    fixes.push({
      key: "retry", label: "Try again", strong: true,
      go: () => run("retry", () => retryWalk({ sourceMountId: issue.sourceMountId! }), "Adding it again. Files already in stay as they are."),
    });
    if (issue.rootNodeId)
      fixes.push({
        key: "stop", label: "Stop syncing",
        go: () => run("stop", () => keepFolder({ nodeId: issue.rootNodeId! }), "Stopped syncing. What came in stays in Spectra."),
      });
  } else if (issue.kind === "removed") {
    if (issue.sourceDeleteId)
      fixes.push({
        key: "restore", label: "Restore", strong: true,
        go: () => run("restore", () => restore({ id: issue.sourceDeleteId! }), "Restored to your Library, as Spectra's own."),
      });
    if (open) fixes.push({ key: "open", label: "Open", go: open });
  } else if (issue.kind === "clash") {
    if (open) fixes.push({ key: "review", label: "Review", strong: true, go: open });
  } else {
    if (issue.workId)
      fixes.push({
        key: "sync", label: issue.kind === "flapping" ? "Sync it" : "Try again", strong: true,
        go: () => run("sync", () => syncNow({ workId: issue.workId! }), "Syncing it now."),
      });
    if (open) fixes.push({ key: "open", label: "Open", go: open });
  }
  return (
    <li className="cx-here-row" data-kind={issue.kind}>
      <span className="min-w-0 flex-1">
        <span className="cx-here-title">{issue.title}</span>
        <span className="cx-here-detail">{issue.detail}</span>
      </span>
      <span className="cx-here-fixes">
        {fixes.map((fix) => (
          <Button key={fix.key} variant={fix.strong ? "secondary" : "ghost"} size="sm" disabled={working !== null} onClick={fix.go}>
            {working === fix.key ? <Icon name="working" size={13} animate /> : null}
            {fix.label}
          </Button>
        ))}
      </span>
    </li>
  );
}

/* ------------------------------------------------------------ what syncs */

function Syncs({ account, sources, former, linked }: { account: AccountOverview; sources: SourceRow[]; former: Details["former"]; linked: number }) {
  // Top-level folders, each with the ones synced inside it (one level shown; deeper ones sit under the nearest).
  const ids = new Set(sources.map((source) => source.sourceMountId));
  const tops = sources.filter((source) => !source.parentMountId || !ids.has(source.parentMountId));
  const under = (id: string) => sources.filter((source) => source.parentMountId === id);
  const files = sources.reduce((sum, source) => sum + source.files, 0);
  const loose = Math.max(0, linked - files);
  const noun = account.provider === "notion" ? "page" : "file";
  return (
    <section className="cx-syncs" aria-label={`What syncs from ${account.nickname}`}>
      <h4 className="cx-syncs-head">
        <span>What syncs</span>
        <span className="cx-syncs-count">
          {plural(sources.length, account.provider === "notion" ? "page tree" : "folder")}
          {loose ? `, ${plural(loose, `single ${noun}`)}` : ""}
        </span>
      </h4>
      {sources.length ? (
        <ul className="cx-syncs-list">
          {tops.map((source) => (
            <SyncRow key={source.sourceMountId} account={account} source={source} depth={0}>
              {under(source.sourceMountId).map((child) => (
                <SyncRow key={child.sourceMountId} account={account} source={child} depth={1} />
              ))}
            </SyncRow>
          ))}
        </ul>
      ) : null}
      {former.length ? (
        <ul className="cx-syncs-former" aria-label="Switched away">
          {former.map((entry) => (
            <FormerRow key={entry.sourceMountId} account={account} entry={entry} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function SyncRow({ account, source, depth, children }: { account: AccountOverview; source: SourceRow; depth: number; children?: React.ReactNode }) {
  const router = useRouter();
  const keep = useMutation(api.sourceMounts.keepInSpectra);
  const retryWalk = useMutation(api.connectionDetails.retryWalk);
  const startLook = useMutation(api.sourceMounts.startLook);
  const [stopping, setStopping] = useState(false);
  const [pending, setPending] = useState(false);
  const look = STATE[source.state];
  const glyph: IconName = account.provider === "notion" ? "notion" : "folder";
  const where = source.place ? `In ${source.place}` : "Top of your Library";
  const show = source.rootNodeId ? () => router.push(`/library?nodeId=${encodeURIComponent(source.rootNodeId!)}`) : null;
  const hasChildren = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <li className="cx-sync" data-depth={depth}>
      <div className="cx-sync-row">
        <Icon name={glyph} size={15} className="cx-sync-glyph" />
        <span className="min-w-0 flex-1">
          {show ? (
            <button type="button" className="cx-sync-name" onClick={show} title="Show in Library">
              {source.title}
            </button>
          ) : (
            <span className="cx-sync-name">{source.title}</span>
          )}
          <span className="cx-sync-meta">
            <span>{where}</span>
            <span>{plural(source.files, account.provider === "notion" ? "page" : "file")}</span>
            {source.computers.length ? (
              <span className="cx-sync-also" title={`The same folder on ${source.computers.join(" and ")}. Spectra keeps one copy; ${source.writes === "computer" ? "the computer" : PROVIDER_NAME[account.provider]} saves changes back.`}>
                <Icon name="computer" size={12} />
                Also on {source.computers[0]}
                {source.computers.length > 1 ? ` +${source.computers.length - 1}` : ""}
              </span>
            ) : null}
          </span>
          {source.note && source.state !== "stopped" ? <span className="cx-sync-note">{source.note}</span> : null}
        </span>
        <span className="cx-sync-state" data-tone={look.tone}>
          <span className="cx-sync-dot" aria-hidden />
          {look.word}
        </span>
        <OverflowMenu
          label={`More for ${source.title}`}
          size={28}
          items={[
            ...(show ? [{ key: "show" as const, label: "Show in Library", icon: "library" as const }] : []),
            ...(source.state === "stopped" ? [{ key: "retry" as const, label: "Try again", icon: "retry" as const }] : []),
            // OneDrive and Drive don't say when a file is added: Spectra looks by itself, and this looks now.
            ...(source.state === "synced" && account.provider !== "notion" && source.followsNew
              ? [{ key: "look" as const, label: "Check for new files", icon: "search" as const }]
              : []),
            ...(source.rootNodeId ? [{ key: "stop" as const, label: "Stop syncing", icon: "unlinked" as const, divided: true }] : []),
          ]}
          onSelect={(key) => {
            if (key === "show") show?.();
            else if (key === "retry") void retryWalk({ sourceMountId: source.sourceMountId }).then(() => toast.success("Adding it again.")).catch((error) => toast.error(plainFailure(error)));
            else if (key === "look")
              void startLook({ sourceMountId: source.sourceMountId, now: true })
                .then((made) => (made.started ? toast.success(`Looking in "${source.title}" for new files.`, { description: "Anything new shows in your Library as it comes in." }) : toast(`"${source.title}" is already being looked through.`)))
                .catch((error) => toast.error(plainFailure(error)));
            else setStopping(true);
          }}
        />
      </div>
      {hasChildren ? <ul className="cx-sync-children" aria-label={`Inside ${source.title}`}>{children}</ul> : null}
      <ConfirmDialog
        open={stopping}
        title={`Stop syncing "${source.title}"?`}
        detail={
          <ul className="cx-change-lines">
            <li data-tone="stop">
              {plural(source.files, account.provider === "notion" ? "page" : "file")} stop following {PROVIDER_NAME[account.provider]}. They stay in your Library as Spectra&apos;s own.
            </li>
            <li data-tone="keep">Nothing changes in {PROVIDER_NAME[account.provider]}.</li>
            <li data-tone="keep">To sync it again, add it from {account.nickname}: each file finds the one it was.</li>
          </ul>
        }
        confirmLabel="Stop syncing"
        destructive
        pending={pending}
        onCancel={() => setStopping(false)}
        onConfirm={() => {
          if (!source.rootNodeId) return;
          setPending(true);
          void keep({ nodeId: source.rootNodeId as Id<"orgNodes"> })
            .then(() => toast.success(`"${source.title}" is Spectra's own now.`))
            .catch((error) => toast.error(plainFailure(error)))
            .finally(() => {
              setPending(false);
              setStopping(false);
            });
        }}
      />
    </li>
  );
}

function FormerRow({ account, entry }: { account: AccountOverview; entry: Details["former"][number] }) {
  const switchBack = useMutation(api.sources.switchBack);
  const [working, setWorking] = useState(false);
  const until = new Date(entry.until).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return (
    <li className="cx-former">
      <Icon name="shuffle" size={14} className="cx-sync-glyph" />
      <span className="min-w-0 flex-1">
        <span className="cx-former-name">{entry.title}</span>
        <span className="cx-sync-meta">
          <span>{entry.movedTo ? `Now through ${entry.movedTo}` : "Kept in Spectra"}</span>
          <span>Switch back until {until}</span>
        </span>
      </span>
      <Button
        variant="ghost"
        size="sm"
        disabled={!entry.canSwitchBack || working}
        title={entry.canSwitchBack ? undefined : `Sign in to ${account.nickname} again first.`}
        onClick={() => {
          setWorking(true);
          void switchBack({ sourceId: entry.sourceId, sourceMountId: entry.sourceMountId })
            .then(() => toast.success(`"${entry.title}" syncs through ${account.nickname} again. Each file finds the one it was.`))
            .catch((error) => toast.error(plainFailure(error)))
            .finally(() => setWorking(false));
        }}
      >
        {working ? <Icon name="working" size={13} animate /> : null}
        Switch back
      </Button>
    </li>
  );
}

/* ------------------------------------------------------------ consequences */

export type AbilityChange = { ability: "files" | "mail" | "calendar" | "tasks"; on: boolean };

/** What a change would do, line by line, read from the account as it is now. */
export function ChangeLines({ connectionId, changes, disconnect }: { connectionId: string; changes?: AbilityChange[]; disconnect?: { remove: boolean } }) {
  const preview = useQuery(api.connectionDetails.previewChange, {
    connectionId: connectionId as Id<"cloudConnections">,
    ...(changes ? { changes } : {}),
    ...(disconnect ? { disconnect } : {}),
  });
  if (!preview) return <span className="cx-change-wait">Working out what changes…</span>;
  return (
    <ul className="cx-change-lines">
      {preview.lines.map((line, index) => (
        <li key={index} data-tone={line.tone}>
          {line.text}
        </li>
      ))}
    </ul>
  );
}
