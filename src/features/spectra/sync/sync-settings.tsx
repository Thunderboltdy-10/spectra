"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons/icon";
import type { IconName } from "@/components/icons/glyphs";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { loadBridgeStatusCache } from "../bridge/client";
import { runLocalDeviceAction } from "../devices/device-actions";
import { importNotionTree } from "../connectors/cloud-links";
import type { SyncSettings } from "../../../../shared/sync-protocol";
import { kindOfPath, type BridgeExclusionChoice } from "../../../../shared/sync-policy";

/*
 * Sync settings (docs/workspace/02-sync.md, "Sync settings"): one synced
 * folder's five questions, the same for a computer, Drive and Notion, each
 * with its current answer and the recommended one first. A choice saves the
 * moment it's pressed, and the row says so with a mark rather than a word.
 */

type Kind = "computer" | "notion" | "google";
type Key = keyof SyncSettings;
type Option = { value: string; label: string; detail?: string; glyph: IconName };

const SOURCE_GLYPH: Record<Kind, IconName> = { computer: "computer", notion: "notion", google: "drive" };
const SOURCE_TINT: Record<Kind, string> = { computer: "var(--accent-cyan)", google: "var(--success)", notion: "var(--text-primary)" };

/** The five questions, worded for the source they're about. */
function questionsFor(kind: Kind, where: string): { key: Key; label: string; options: Option[]; unanswered?: string }[] {
  const computer = kind === "computer";
  const thing = kind === "notion" ? "pages" : "files";
  return [
    {
      key: "when",
      label: "When to sync",
      options: [
        { value: "automatically", label: "Automatically", glyph: "syncing" },
        { value: "only-sync-now", label: "Only when I press Sync now", glyph: "pointer" },
      ],
    },
    {
      key: "newFiles",
      label: `New ${thing} in this folder`,
      options: [
        { value: "add", label: "Add them automatically", glyph: "add" },
        { value: "show-under-new", label: "Show them under New first", detail: "You pick what comes in.", glyph: "inbox" },
      ],
    },
    {
      key: "onDelete",
      label: "When I delete something here",
      unanswered: "Spectra asks the first time you delete something here.",
      options: [
        { value: "both", label: "Delete it in both places", detail: computer ? `It goes to the Recycle Bin on ${where}.` : undefined, glyph: "trash" },
        { value: "spectra-only", label: "Only remove it from Spectra", detail: computer ? `The file stays on ${where}.` : undefined, glyph: "remove" },
        ...(computer ? [{ value: "ask", label: "Ask me each time", glyph: "help" as IconName }] : []),
      ],
    },
    ...(computer
      ? [{
          key: "kept" as Key,
          label: "Where it's kept",
          options: [
            { value: "computer-and-spectra", label: "On this computer and in Spectra", detail: "It opens even when the computer is off.", glyph: "storage" as IconName },
            { value: "computer-only", label: "Only on this computer", detail: "Other devices open it while the computer is on.", glyph: "computer" as IconName },
          ],
        }]
      : []),
    {
      key: "moves",
      label: "When I move things here",
      options: [
        { value: "at-source-too", label: computer ? `Move them on ${where} too` : "Move them at the source too", glyph: "arrowRight" },
        { value: "only-in-spectra", label: "Only move them in Spectra", detail: "They stay synced wherever you put them.", glyph: "folderTree" },
      ],
    },
  ];
}

export function SyncSettingsDialog({ nodeId, onClose }: { nodeId: string | null; onClose: () => void }) {
  return (
    <Dialog open={nodeId !== null} onOpenChange={(open) => !open && onClose()}>
      {nodeId ? <SyncSettingsBody nodeId={nodeId as Id<"orgNodes">} onClose={onClose} /> : null}
    </Dialog>
  );
}

function SyncSettingsBody({ nodeId, onClose }: { nodeId: Id<"orgNodes">; onClose: () => void }) {
  const data = useQuery(api.syncSettings.forNode, { nodeId });
  const change = useMutation(api.syncSettings.change);
  const turnOn = useMutation(api.syncSettings.turnOnNewSync);
  const bringIn = useMutation(api.syncSettings.bringKindsIn);
  // Kinds brought in while the panel is open: the computer's list catches up on its next look.
  const [broughtIn, setBroughtIn] = useState<ReadonlySet<BridgeExclusionChoice>>(new Set());
  const bring = async (kinds: BridgeExclusionChoice[]) => {
    await bringIn({ nodeId, kinds, idempotencyKey: `kinds:${nodeId}:${kinds.join(",")}:${Date.now()}` });
    setBroughtIn((current) => new Set([...current, ...kinds]));
    // On the computer that holds the folder, look again now rather than at the next pass.
    const grantId = data && "grantId" in data ? data.grantId : null;
    if (grantId && loadBridgeStatusCache()?.mounts?.some((mount) => mount.id === grantId))
      void runLocalDeviceAction({ action: "retry_folder", grantId });
  };
  // What was just pressed, shown at once while the server agrees.
  const [pending, setPending] = useState<Partial<Record<Key, string>>>({});
  const [saved, setSaved] = useState<Key | null>(null);
  const savedTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  const choose = async (key: Key, value: string) => {
    setPending((current) => ({ ...current, [key]: value }));
    try {
      await change({ nodeId, setting: { key, value } as never, idempotencyKey: `settings:${nodeId}:${key}:${value}:${Date.now()}` });
      window.clearTimeout(savedTimer.current);
      setSaved(key);
      savedTimer.current = window.setTimeout(() => setSaved(null), 1600);
    } catch {
      toast.error("That didn't save. Try again.");
    } finally {
      setPending((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  };

  const kind = (data?.kind ?? "computer") as Kind;
  const tint = SOURCE_TINT[kind];
  return (
    <DialogContent className="sync-settings" aria-describedby="sync-settings-hint" style={{ "--tile-tint": tint } as CSSProperties}>
      {data === undefined ? (
        <div className="sync-settings-loading" aria-busy>
          <WorkingMark />
        </div>
      ) : data === null ? (
        <div className="sync-settings-gone">
          <DialogTitle className="text-heading font-semibold">Sync settings</DialogTitle>
          <DialogDescription id="sync-settings-hint">This folder doesn&apos;t sync anymore.</DialogDescription>
        </div>
      ) : (
        <>
          <header className="sync-settings-head">
            <div className="sync-settings-pair" aria-hidden>
              <span className="sync-settings-tile">
                <Icon name={SOURCE_GLYPH[kind]} size={18} />
              </span>
              <svg className="sync-settings-line" viewBox="0 0 64 12" width="64" height="12" data-flow={data.settings.when === "automatically" ? "on" : undefined}>
                <path className="sync-settings-line-track" d="M4 6 H60" />
                <path className="sync-settings-line-flow" d="M4 6 H60" />
              </svg>
              <span className="sync-settings-tile sync-settings-tile--library">
                <Icon name="folder" size={18} />
              </span>
            </div>
            <DialogTitle className="sync-settings-title">{data.name}</DialogTitle>
            <DialogDescription id="sync-settings-hint" className="sync-settings-where">
              Synced with {data.where}
              {data.files ? ` · ${data.files === 1 ? "1 file" : `${data.files} files`}` : ""}
            </DialogDescription>
          </header>

          <div className="sync-settings-questions">
            {data.legacy ? <NewSyncOffer where={data.where} onTurnOn={() => turnOn({ nodeId })} /> : null}
            {data.kind === "computer" && (data.skippedKinds.includes("pdf") || data.skippedKinds.includes("image")) ? (
              <MediaOffer onAdd={() => bring(["pdf", "image"])} />
            ) : null}
            {questionsFor(kind, data.where).map((question) => {
              const fixed = (data.fixed as Partial<Record<Key, string>>)[question.key];
              const current = pending[question.key] ?? (data.settings[question.key] as string | null);
              return (
                <fieldset key={question.key} className="sync-q" data-fixed={fixed ? "true" : undefined}>
                  <legend className="sync-q-label">
                    {question.label}
                    <span className="sync-q-saved" data-on={saved === question.key ? "true" : undefined} aria-live="polite">
                      {saved === question.key ? <Icon name="done" size={13} aria-label="Saved" /> : null}
                    </span>
                  </legend>
                  {fixed ? (
                    <p className="sync-q-fixed">
                      <Icon name={question.options.find((option) => option.value === current)?.glyph ?? "info"} size={15} />
                      <span>
                        <strong>{question.options.find((option) => option.value === current)?.label}</strong>
                        <span className="sync-q-why">{fixed}</span>
                      </span>
                    </p>
                  ) : (
                    <div className="sync-q-options" role="radiogroup" aria-label={question.label} data-count={question.options.length}>
                      {question.options.map((option, index) => {
                        const checked = current === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={checked}
                            className="sync-q-option"
                            data-recommended={index === 0 && current === null ? "true" : undefined}
                            disabled={Boolean(pending[question.key])}
                            onClick={() => !checked && void choose(question.key, option.value)}
                          >
                            <span className="sync-q-dot" aria-hidden />
                            <Icon name={option.glyph} size={15} className="sync-q-glyph" />
                            <span className="sync-q-text">
                              <span className="sync-q-name">{option.label}</span>
                              {option.detail ? <span className="sync-q-detail">{option.detail}</span> : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {current === null && question.unanswered ? <p className="sync-q-hint">{question.unanswered}</p> : null}
                </fieldset>
              );
            })}
            {data.kind === "computer" && data.grantId ? (
              <SkippedFiles grantId={data.grantId} skippedKinds={data.skippedKinds} broughtIn={broughtIn} onBringIn={bring} />
            ) : null}
          </div>

          <SyncSettingsFooter data={data} onStopped={onClose} />
        </>
      )}
    </DialogContent>
  );
}

/** A folder from before folders and deletes synced: one offer, gone once it's on. */
function NewSyncOffer({ where, onTurnOn }: { where: string; onTurnOn: () => Promise<unknown> }) {
  const [state, setState] = useState<"idle" | "working" | "done">("idle");
  return (
    <section className="sync-settings-offer" data-state={state}>
      <Icon name={state === "done" ? "done" : "folderTree"} size={18} className="sync-settings-offer-glyph" />
      <div className="sync-settings-offer-text">
        <strong>{state === "done" ? "Folders and deletes sync now" : "Sync folders and deletes too?"}</strong>
        <span>
          {state === "done"
            ? `Something deleted on ${where} goes to Spectra's Trash, where you can restore it.`
            : `Right now, deleting a file on ${where} leaves it in Spectra. Turn this on and it goes to Spectra's Trash instead.`}
        </span>
      </div>
      {state === "done" ? null : (
        <Button
          variant="secondary"
          size="sm"
          disabled={state === "working"}
          onClick={() => {
            setState("working");
            onTurnOn().then(() => setState("done"), () => {
              setState("idle");
              toast.error("That didn't turn on. Try again.");
            });
          }}
        >
          {state === "working" ? <Icon name="working" size={14} animate /> : null}
          Turn on
        </Button>
      )}
    </section>
  );
}

/** An older folder still leaving PDFs and images on the computer: one offer to bring them in. */
function MediaOffer({ onAdd }: { onAdd: () => Promise<unknown> }) {
  const [state, setState] = useState<"idle" | "working" | "done">("idle");
  return (
    <section className="sync-settings-offer sync-settings-offer--media" data-state={state}>
      <span className="sync-media-pair" aria-hidden>
        <Icon name={state === "done" ? "done" : "pdf"} size={16} />
        {state === "done" ? null : <Icon name="image" size={16} />}
      </span>
      <div className="sync-settings-offer-text">
        <strong>{state === "done" ? "PDFs and images are coming in" : "Add PDFs and images too?"}</strong>
        <span>{state === "done" ? "They open right in Spectra." : "This folder leaves them on the computer. In Spectra they open in the viewer."}</span>
      </div>
      {state === "done" ? null : (
        <Button
          variant="secondary"
          size="sm"
          disabled={state === "working"}
          onClick={() => {
            setState("working");
            onAdd().then(() => setState("done"), () => {
              setState("idle");
              toast.error("That didn't change. Try again.");
            });
          }}
        >
          {state === "working" ? <Icon name="working" size={14} animate /> : null}
          Add them
        </Button>
      )}
    </section>
  );
}

type SkippedFile = { path: string; reason: string };
export type SkippedGroup = { key: string; label: string; glyph: IconName; kind?: BridgeExclusionChoice; items: SkippedFile[] };

const KIND_SKIP: Record<BridgeExclusionChoice, { label: string; glyph: IconName }> = {
  pdf: { label: "PDFs are left out here", glyph: "pdf" },
  image: { label: "Images are left out here", glyph: "image" },
  video: { label: "Videos aren't synced", glyph: "play" },
  audio: { label: "Audio isn't synced", glyph: "mic" },
  archive: { label: "Archives aren't synced", glyph: "archive" },
  installer: { label: "Installers aren't synced", glyph: "download" },
};
const OTHER_SKIP: Record<string, { label: string; glyph: IconName }> = {
  "too-large": { label: "Over 100 MB", glyph: "gauge" },
  ignored: { label: "You chose Not now", glyph: "hidden" },
  waiting: { label: "Waiting for you to add them", glyph: "pending" },
  unsupported: { label: "Their name or type can't sync", glyph: "problem" },
};

/**
 * What the computer leaves out, worked out when the panel opens (02-sync.md,
 * "What comes in"): one group per reason, a kind's group with "Add them
 * anyway". Size can't be overridden.
 */
export function groupSkipped(items: readonly SkippedFile[]): SkippedGroup[] {
  const groups = new Map<string, SkippedGroup>();
  for (const item of items) {
    const kind = item.reason === "excluded" ? kindOfPath(item.path) : null;
    const key = kind ? `kind:${kind}` : item.reason;
    const words = kind ? KIND_SKIP[kind] : (OTHER_SKIP[item.reason] ?? { label: "Left out by a filter", glyph: "filter" as IconName });
    const group = groups.get(key) ?? { key, ...words, ...(kind ? { kind } : {}), items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length);
}

const SHOWN_PER_GROUP = 6;

function SkippedFiles({
  grantId,
  skippedKinds,
  broughtIn,
  onBringIn,
}: {
  grantId: string;
  skippedKinds: readonly BridgeExclusionChoice[];
  broughtIn: ReadonlySet<BridgeExclusionChoice>;
  onBringIn: (kinds: BridgeExclusionChoice[]) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState<BridgeExclusionChoice | null>(null);
  const [items] = useState(() => loadBridgeStatusCache()?.mounts?.find((mount) => mount.id === grantId)?.notIncluded ?? []);
  const groups = groupSkipped(items);
  if (groups.length === 0) return null;
  return (
    <section className="sync-skipped" data-open={open || undefined}>
      <button type="button" className="sync-skipped-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevronRight" size={14} className="sync-skipped-twist" />
        <span className="sync-skipped-title">Skipped files</span>
        <span className="sync-skipped-chips" aria-hidden>
          {groups.slice(0, 4).map((group, index) => (
            <span key={group.key} className="sync-skipped-chip" style={{ "--chip-index": index } as CSSProperties}>
              <Icon name={group.glyph} size={12} />
            </span>
          ))}
        </span>
        <span className="sync-skipped-count">{items.length}</span>
      </button>
      {open ? (
        <div className="sync-skipped-groups">
          {groups.map((group, index) => {
            const done = group.kind ? broughtIn.has(group.kind) || !skippedKinds.includes(group.kind) : false;
            return (
              <div key={group.key} className="sync-skipped-group" data-done={done || undefined} style={{ "--group-index": index } as CSSProperties}>
                <div className="sync-skipped-head">
                  <Icon name={done ? "done" : group.glyph} size={14} className="sync-skipped-glyph" />
                  <span className="sync-skipped-label">{done ? "Coming in" : group.label}</span>
                  <span className="sync-skipped-n">{group.items.length}</span>
                  {group.kind && !done ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={working !== null}
                      onClick={() => {
                        const kind = group.kind!;
                        setWorking(kind);
                        onBringIn([kind])
                          .catch(() => toast.error("That didn't change. Try again."))
                          .finally(() => setWorking(null));
                      }}
                    >
                      {working === group.kind ? <Icon name="working" size={13} animate /> : <Icon name="add" size={13} />}
                      Add them anyway
                    </Button>
                  ) : null}
                </div>
                <ul className="sync-skipped-list">
                  {group.items.slice(0, SHOWN_PER_GROUP).map((item) => {
                    const parts = item.path.split(/[\\/]/);
                    const name = parts.pop() ?? item.path;
                    return (
                      <li key={item.path} title={item.path}>
                        <span className="sync-skipped-name">{name}</span>
                        {parts.length ? <span className="sync-skipped-folder">{parts.join(" › ")}</span> : null}
                      </li>
                    );
                  })}
                  {group.items.length > SHOWN_PER_GROUP ? (
                    <li className="sync-skipped-more">and {group.items.length - SHOWN_PER_GROUP} more</li>
                  ) : null}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

type SettingsData = NonNullable<FunctionReturnType<typeof api.syncSettings.forNode>>;

/** Sync now, Pause and Stop syncing: for a computer they run on it, so only from that computer. */
function SyncSettingsFooter({ data, onStopped }: { data: SettingsData; onStopped: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [found, setFound] = useState<number | null>(null);
  const local = data.grantId ? loadBridgeStatusCache()?.mounts?.find((mount) => mount.id === data.grantId) : null;
  const [paused, setPaused] = useState(Boolean(local?.paused));

  if (data.kind === "notion") {
    const scan = async () => {
      if (!data.connectionId || !data.rootExternalId) return;
      setBusy("scan");
      try {
        const result = await importNotionTree({ connectionId: data.connectionId, pageId: data.rootExternalId, scan: true });
        setFound(result.added);
      } catch {
        toast.error("Couldn't reach Notion. Try again.");
      } finally {
        setBusy(null);
      }
    };
    return (
      <footer className="sync-settings-foot">
        <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void scan()}>
          <Icon name="syncing" size={14} animate={busy === "scan"} />
          Check for new pages
        </Button>
        {found !== null ? (
          <span className="sync-settings-found" key={found}>
            <Icon name="done" size={14} />
            {found === 0 ? "Nothing new" : found === 1 ? "1 new page" : `${found} new pages`}
          </span>
        ) : null}
      </footer>
    );
  }
  if (data.kind !== "computer") return null;
  if (!local) {
    return (
      <footer className="sync-settings-foot sync-settings-foot--elsewhere">
        <Icon name="computer" size={14} />
        <span>Sync now, Pause and Stop syncing work from Spectra on {data.where}.</span>
      </footer>
    );
  }
  const run = async (action: "retry_folder" | "pause_folder" | "resume_folder" | "remove_folder") => {
    setBusy(action);
    const outcome = await runLocalDeviceAction({ action, grantId: data.grantId! });
    setBusy(null);
    if (outcome.status === "failed") toast.error(outcome.message);
    else if (action === "pause_folder" || action === "resume_folder") setPaused(action === "pause_folder");
    else if (action === "remove_folder") onStopped();
    else toast.success("Syncing it now.");
  };
  return (
    <footer className="sync-settings-foot">
      <Button variant="secondary" size="sm" disabled={busy !== null || paused} onClick={() => void run("retry_folder")}>
        <Icon name="syncing" size={14} animate={busy === "retry_folder"} />
        Sync now
      </Button>
      <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void run(paused ? "resume_folder" : "pause_folder")}>
        <Icon name={paused ? "play" : "pause"} size={14} />
        {paused ? "Resume" : "Pause"}
      </Button>
      <span className="flex-1" />
      <Button variant="ghost" size="sm" className="text-[var(--danger)]" disabled={busy !== null} onClick={() => setStopping(true)}>
        Stop syncing
      </Button>
      <ConfirmDialog
        open={stopping}
        title={`Stop syncing ${data.name}?`}
        detail={`Everything stays: the files on ${data.where}, and what's in Spectra. They just stop updating each other.`}
        confirmLabel="Stop syncing"
        destructive
        pending={busy === "remove_folder"}
        onCancel={() => setStopping(false)}
        onConfirm={() => void run("remove_folder").then(() => setStopping(false))}
      />
    </footer>
  );
}

/* ------------------------------------------------------------ first-time questions */

type Question = FunctionReturnType<typeof api.syncSettings.questions>[number];

/**
 * A delete or move in a computer's synced folder with no answer yet waits
 * here, asked once per folder (02-sync.md, "First-time questions"). The
 * answer settles everything waiting in that folder and is remembered, so the
 * card never comes back for it.
 */
export function SyncQuestions({ onOpenSettings }: { onOpenSettings?: (nodeId: string) => void }) {
  const questions = useQuery(api.syncSettings.questions, {});
  const answer = useMutation(api.syncSettings.answerQuestion);
  // Answered cards leave at once, before the server's list catches up.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const open = (questions ?? []).filter((question) => !answered.has(`${question.mountId}:${question.operation}`));
  if (open.length === 0) return null;

  const reply = (question: Question, value: string) => {
    const key = `${question.mountId}:${question.operation}`;
    setAnswered((current) => new Set(current).add(key));
    const asked = question.operation === "delete"
      ? { operation: "delete" as const, answer: value as "both" | "spectra-only" }
      : { operation: "move" as const, answer: value as "at-source-too" | "only-in-spectra" };
    answer({ mountId: question.mountId as Id<"bridgeMounts">, question: asked, idempotencyKey: `question:${key}:${question.at}` }).then(
      () => toast.success(value === "both" || value === "at-source-too" ? `Done on ${question.where} too.` : "Done in Spectra only.", {
        action: question.nodeId && onOpenSettings ? { label: "Sync settings", onClick: () => onOpenSettings(question.nodeId!) } : undefined,
      }),
      () => {
        setAnswered((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
        toast.error("That answer didn't save. Try again.");
      },
    );
  };

  return (
    <div className="sync-asks" role="region" aria-label="Sync questions">
      {open.slice(0, 3).map((question) => {
        const many = question.count > 1;
        const what = many ? `${question.count} ${question.operation === "delete" ? "files" : "items"}` : `“${question.first}”`;
        const options = question.operation === "delete"
          ? [{ value: "both", label: "Delete in both places", primary: true }, { value: "spectra-only", label: "Only remove from Spectra" }]
          : [{ value: "only-in-spectra", label: "Only move in Spectra", primary: true }, { value: "at-source-too", label: `Move on ${question.where} too` }];
        return (
          <article key={`${question.mountId}:${question.operation}`} className="sync-ask" data-operation={question.operation}>
            <span className="sync-ask-glyph" aria-hidden>
              <Icon name={question.operation === "delete" ? "trash" : "arrowRight"} size={16} animate />
            </span>
            <div className="sync-ask-text">
              <strong>
                {question.operation === "delete" ? `Delete ${what} on ${question.where} too?` : `Move ${what} on ${question.where} too?`}
              </strong>
              <span>Spectra remembers this for {question.folder}.</span>
            </div>
            <div className="sync-ask-actions">
              {options.map((option) => (
                <Button key={option.value} variant={option.primary ? "primary" : "ghost"} size="sm" onClick={() => reply(question, option.value)}>
                  {option.label}
                </Button>
              ))}
            </div>
          </article>
        );
      })}
    </div>
  );
}
