"use client";

import Link from "next/link";
import { useState } from "react";
import { useConvex, useConvexAuth, useMutation } from "convex/react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SelectField } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { usePathname } from "next/navigation";
import { bridgeUnavailableHere, bridgeUnavailableReason, useBridgeAvailability } from "../bridge/availability";
import { DEVICES_HREF } from "../bridge/client";
import { backUpNow, restoreBackups } from "../bridge/device-backup";
import { deviceStoreSummary, useDeviceState, type WorkStorage } from "../bridge/device-works";
import { accountStorageMatches, accountStorageRevision } from "@/lib/account-storage-scope";
import { humanizePublicFailure } from "../bridge/humanize";
import { useSetupScene } from "../onboarding/setup-scene";
import { WORK_STORAGE_LOCK_DAYS, workStorageLockedUntil } from "../../../../shared/work-storage-lock";

/*
 * Where someone's work lives, told as what it means for them: what happens
 * offline, on another computer, and if this one is lost. The pictures carry
 * most of it; the rest is three short lines per choice.
 */

type Impact = { good: boolean; text: string };

/** How many computers someone uses decides what is recommended: a backup for one, online for several. */
export type Computers = "one" | "several";

export const RECOMMENDED: Record<Computers, WorkStorage> = { one: "device_backup", several: "cloud" };

const BACKUP_PROMISE = "A copy is saved online once a day, so losing this computer costs a day at most";

const CHOICES: ReadonlyArray<{ value: WorkStorage; label: string; note: string; impacts: Impact[] }> = [
  {
    value: "device_only",
    label: "Only this computer",
    note: "Nothing is kept online",
    impacts: [
      { good: true, text: "Your writing never leaves this computer on its own" },
      { good: true, text: "Opens and saves instantly, even offline" },
      { good: false, text: "If this computer is lost, so is your work" },
    ],
  },
  {
    value: "device_backup",
    label: "This computer, with a backup",
    note: "Best if this computer could be lost",
    impacts: [
      { good: true, text: "Opens and saves instantly, even offline" },
      { good: true, text: BACKUP_PROMISE },
      { good: true, text: "Your other computers open it from the backup" },
      { good: false, text: "Other computers see changes after the next backup, not on every edit" },
    ],
  },
  {
    value: "cloud",
    label: "Online, for every computer",
    note: "Best with several computers",
    impacts: [
      { good: true, text: "Opens on any computer you sign in on" },
      { good: true, text: "Every computer sees each edit as it's made" },
      { good: true, text: "Nothing to keep running" },
      { good: false, text: "Slower, and needs a connection to save" },
    ],
  },
];

/** The backup line, said for how often it actually runs. */
function backupPromise(everyHours: number | undefined) {
  if (!everyHours || everyHours === 24) return BACKUP_PROMISE;
  const span = everyHours < 24 ? `${everyHours} hours` : everyHours === 168 ? "a week" : `${Math.round(everyHours / 24)} days`;
  const often = everyHours < 24 ? `every ${everyHours} hours` : everyHours === 168 ? "once a week" : `every ${Math.round(everyHours / 24)} days`;
  return `A copy is saved online ${often}, so losing this computer costs ${span} of work at most`;
}

const COMPUTER_ANSWERS = [
  { value: "one", label: "one computer" },
  { value: "several", label: "several computers" },
];

const BACKUP_TIMES = [
  { value: "6", label: "Every 6 hours" },
  { value: "24", label: "Every day" },
  { value: "72", label: "Every 3 days" },
  { value: "168", label: "Every week" },
];

function when(at: number) {
  const date = new Date(at);
  const today = new Date();
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return `today at ${time}`;
  return `${date.toLocaleDateString([], { day: "numeric", month: "short" })} at ${time}`;
}

/** Where the work sits, what travels, and how often. */
function WorkHomePicture({ value }: { value: WorkStorage }) {
  const here = value !== "cloud";
  const held = "var(--brand-primary)";
  const idle = "var(--border-strong)";
  return (
    <svg viewBox="0 0 132 52" width="132" height="52" aria-hidden className="shrink-0">
      <rect x="6" y="9" width="40" height="27" rx="4" fill={here ? `color-mix(in oklab, ${held} 16%, transparent)` : "none"} stroke={here ? held : idle} strokeWidth="1.6" />
      <path d="M1 41h50" stroke={here ? held : idle} strokeWidth="2" strokeLinecap="round" />
      {here ? (
        <g fill={held}>
          <rect x="17" y="15" width="18" height="2.4" rx="1.2" />
          <rect x="17" y="20" width="18" height="2.4" rx="1.2" opacity="0.7" />
          <rect x="17" y="25" width="12" height="2.4" rx="1.2" opacity="0.45" />
        </g>
      ) : null}
      {value === "device_only" ? (
        <path d="M58 26h20M88 18l18 18M106 18L88 36" stroke={idle} strokeWidth="1.6" strokeLinecap="round" strokeDasharray="0" opacity="0.8" />
      ) : (
        <path
          d="M52 26h28"
          stroke={held}
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeDasharray={value === "device_backup" ? "2 5" : undefined}
          fill="none"
        />
      )}
      <path
        d="M92 38a9 9 0 0 1-1.5-17.9A12 12 0 0 1 113.6 22 8 8 0 0 1 113 38z"
        fill={value === "cloud" ? `color-mix(in oklab, ${held} 16%, transparent)` : "none"}
        stroke={value === "cloud" ? held : value === "device_only" ? "none" : idle}
        strokeWidth="1.6"
      />
      {value === "cloud" ? (
        <g fill={held}>
          <rect x="95" y="25" width="16" height="2.2" rx="1.1" />
          <rect x="95" y="30" width="10" height="2.2" rx="1.1" opacity="0.6" />
        </g>
      ) : null}
    </svg>
  );
}

function ChoiceCard({
  choice,
  selected,
  recommended,
  unavailable,
  backupEveryHours,
  onChoose,
}: {
  choice: (typeof CHOICES)[number];
  backupEveryHours?: number;
  selected: boolean;
  recommended: boolean;
  unavailable: string | null;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={Boolean(unavailable)}
      title={unavailable ?? undefined}
      onClick={onChoose}
      className="work-home-card"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-ui font-medium text-[var(--text-primary)]">{choice.label}</span>
          <span className="work-home-note" data-recommended={recommended || undefined}>
            {recommended ? `Recommended. ${choice.note}` : choice.note}
          </span>
        </span>
        <WorkHomePicture value={choice.value} />
      </span>
      <span className="mt-2 block space-y-1">
        {choice.impacts.map((impact) => (
          <span key={impact.text} className="work-home-impact" data-good={impact.good}>
            <span aria-hidden className="work-home-impact-mark" />
            {impact.text === BACKUP_PROMISE ? backupPromise(backupEveryHours) : impact.text}
          </span>
        ))}
      </span>
    </button>
  );
}

function longDay(at: number) {
  return new Date(at).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function works(count: number) {
  return count === 1 ? "One artifact" : `${count} artifacts`;
}

/** A move as words and a share done, for the choice's footer and for Activity. */
export function moveProgress(move: {
  to: "device" | "cloud";
  state: string;
  total: number | null;
  moved: number;
  stayed: number;
  left: number;
  later: number;
}) {
  const toCloud = move.to === "cloud";
  const done = move.moved + move.stayed + move.left;
  const total = move.total ?? 0;
  if (move.state === "done")
    return {
      words: move.moved
        ? `${works(move.moved)} moved ${toCloud ? "online" : "to this computer"}.`
        : toCloud
          ? "Everything is online."
          : "Everything is on this computer.",
      share: 1,
      done: true,
    };
  if (move.state !== "moving" || !total)
    return {
      words: toCloud ? "Getting ready to move your artifacts online." : "Getting ready to move your artifacts to this computer.",
      share: null,
      done: false,
    };
  const waiting = move.later > 0 && done + move.later >= total;
  return {
    words: waiting
      ? `${works(move.later)} open or just edited ${move.later === 1 ? "moves" : "move"} once closed.`
      : `Moving ${Math.min(done + 1, total)} of ${total} ${toCloud ? "online" : "to this computer"}. Spectra can be closed meanwhile.`,
    share: Math.min(1, done / total),
    done: false,
  };
}

/** How long a finished move is still told about. */
const MOVED_SHOWN_MS = 30 * 60_000;

/** Where the move that follows a choice has got to, and the way to ask for one. */
function MoveWorks({ storage }: { storage: WorkStorage }) {
  const { storeId } = useDeviceState();
  const toCloud = storage === "cloud";
  const row = useQuery(api.deviceMoves.current, storeId ? {} : "skip");
  // Only this choice's own move, and for a computer, this one's.
  const move =
    row && row.to === (toCloud ? "cloud" : "device") && (toCloud || !row.storeId || row.storeId === storeId) ? row : null;
  const underWay = Boolean(move && move.state !== "done");
  // Counting reads the whole library, so it waits for a move to be over.
  const counts = useQuery(api.deviceWorks.counts, storeId && row !== undefined && !underWay ? { storeId } : "skip");
  const start = useMutation(api.deviceMoves.start);
  const [asking, setAsking] = useState(false);
  const [now] = useState(() => Date.now());
  if (!storeId || row === undefined) return null;
  const progress = move ? moveProgress(move) : null;
  if (move && progress && (underWay || (move.moved > 0 && now - move.updatedAt < MOVED_SHOWN_MS))) {
    return (
      <div className="work-home-footer work-home-move" role="status" data-done={progress.done || undefined}>
        <span className="min-w-0 text-caption text-[var(--text-secondary)]">{progress.words}</span>
        <span
          aria-hidden
          className="work-home-progress"
          data-waiting={progress.share === null || undefined}
        >
          <span style={progress.share === null ? undefined : { transform: `scaleX(${progress.share})` }} />
        </span>
      </div>
    );
  }
  if (!counts) return null;
  const total = toCloud ? counts.here : counts.cloud;
  if (!total) return null;
  // Everything left has a reason to stay, so there is nothing to ask for.
  const settled = Boolean(move && move.stayed >= total);
  return (
    <div className="work-home-footer">
      <span className="min-w-0 text-caption text-[var(--text-secondary)]">
        {toCloud
          ? `${works(total)} ${total === 1 ? "is" : "are"} on this computer.`
          : settled
            ? `${works(total)} ${total === 1 ? "stays" : "stay"} online, shared or synced with a file.`
            : `${works(total)} ${total === 1 ? "is" : "are"} still online.`}
      </span>
      {settled ? null : (
        <Button
          size="sm"
          variant="secondary"
          disabled={asking}
          onClick={() => {
            setAsking(true);
            void start({ storeId })
              .catch(() => toast.error("The move couldn't start. Try again."))
              .finally(() => setAsking(false));
          }}
        >
          {toCloud ? "Move them online" : "Move them here"}
        </Button>
      )}
    </div>
  );
}

function BackupControls({ settings }: { settings: { backupEveryHours: number; lastBackupAt: number | null; lastFullBackupAt: number | null; storage: string | null } }) {
  const choose = useMutation(api.deviceWorks.choose);
  const uploadUrl = useMutation(api.deviceWorks.backupUploadUrl);
  const record = useMutation(api.deviceWorks.recordBackup);
  const [busy, setBusy] = useState(false);
  const backup = async () => {
    const revision = accountStorageRevision();
    if (!accountStorageMatches(revision)) return;
    setBusy(true);
    try {
      const result = await backUpNow(
        settings,
        {
          uploadUrl: () => uploadUrl({ blobs: true }),
          record: (input) => record({ ...input, storageId: input.storageId as Id<"_storage"> | undefined }),
        },
        { force: true },
      );
      if (!accountStorageMatches(revision)) return;
      if (result.state === "saved") toast.success("Backed up.");
      else if (result.state === "empty") toast.info("There's nothing on this computer to back up yet.");
      else toast.info("Nothing has changed since the last backup.");
    } catch (error) {
      if (!accountStorageMatches(revision)) return;
      toast.error(error instanceof Error ? error.message : "The backup didn't finish. It will try again later.");
    } finally {
      if (accountStorageMatches(revision)) setBusy(false);
    }
  };
  return (
    <div className="work-home-footer">
      <span className="min-w-0 text-caption text-[var(--text-secondary)]">
        {settings.lastBackupAt ? `Last backed up ${when(settings.lastBackupAt)}.` : "Not backed up yet."}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <SelectField
          ariaLabel="How often to back up"
          value={String(settings.backupEveryHours)}
          options={BACKUP_TIMES}
          onChange={(value: string) => void choose({ storage: "device_backup", backupEveryHours: Number(value) })}
        />
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => backup()}>
          Back up now
        </Button>
      </span>
    </div>
  );
}

type BackupChain = {
  storeId: string;
  computerName: string | null;
  at: number;
  backups: Array<{ url: string | null }>;
};

function copyAge(at: number) {
  return new Date(at).toLocaleString(undefined, { weekday: "long", hour: "2-digit", minute: "2-digit" });
}

/** A new or emptied computer can take the backed-up work back, from the computer it names. */
function BringBackBackup() {
  const { storeId } = useDeviceState();
  const convex = useConvex();
  const adopt = useMutation(api.deviceWorks.adoptRestored);
  const counts = useQuery(api.deviceWorks.counts, storeId ? { storeId } : "skip");
  const [busy, setBusy] = useState(false);
  const [offer, setOffer] = useState<BackupChain | null>(null);
  if (!storeId || !counts?.elsewhere) return null;
  const choose = async () => {
    const revision = accountStorageRevision();
    if (!accountStorageMatches(revision)) return;
    setBusy(true);
    try {
      const chains = await convex.query(api.deviceWorks.backupsToRestore, { storeId });
      if (!accountStorageMatches(revision)) return;
      // The computer backed up most recently is the one most likely meant.
      const newest = [...chains].sort((left, right) => right.at - left.at)[0];
      if (!newest) {
        toast.info("There's no backup to bring back. Open Spectra on the computer that holds this artifact.");
        return;
      }
      setOffer(newest);
    } catch (error) {
      if (!accountStorageMatches(revision)) return;
      toast.error(error instanceof Error ? error.message : "The backup couldn't be found.");
    } finally {
      if (accountStorageMatches(revision)) setBusy(false);
    }
  };
  const bring = async (chain: BackupChain) => {
    const revision = accountStorageRevision();
    if (!accountStorageMatches(revision)) return;
    setOffer(null);
    setBusy(true);
    try {
      const restored = await restoreBackups(chain.backups);
      if (!accountStorageMatches(revision)) return;
      await deviceStoreSummary();
      if (!accountStorageMatches(revision)) return;
      let adopted = 0;
      for (let at = 0; at < restored.length; at += 200)
        adopted += (await adopt({ storeId, artifactIds: restored.slice(at, at + 200) })).adopted;
      if (!accountStorageMatches(revision)) return;
      toast.success(`${adopted === 1 ? "One artifact is" : `${adopted} artifacts are`} on this computer now.`);
    } catch (error) {
      if (!accountStorageMatches(revision)) return;
      toast.error(error instanceof Error ? error.message : "The backup couldn't be brought back.");
    } finally {
      if (accountStorageMatches(revision)) setBusy(false);
    }
  };
  const source = offer?.computerName || "your other computer";
  return (
    <div className="work-home-footer">
      <span className="min-w-0 text-caption text-[var(--text-secondary)]">
        {counts.elsewhere === 1 ? "One artifact is" : `${counts.elsewhere} artifacts are`} on another computer.
      </span>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => choose()}>
        {counts.elsewhere === 1 ? "Bring it here" : "Bring them here"}
      </Button>
      <ConfirmDialog
        open={Boolean(offer)}
        pending={busy}
        title={offer?.computerName ? `Bring the backup from ${offer.computerName}?` : "Bring the backup here?"}
        detail={
          offer
            ? `This copy is from ${copyAge(offer.at)}. Anything written on ${source} after that is merged in when that computer next opens Spectra.`
            : ""
        }
        confirmLabel="Bring it here"
        onCancel={() => setOffer(null)}
        onConfirm={() => {
          if (offer) void bring(offer);
        }}
      />
    </div>
  );
}

/** `value`/`onValue` hand the answer to the caller instead of saving it (Setup saves on Continue). */
export function WorkHomeChoice({
  compact = false,
  value: held,
  onValue,
  computers,
}: {
  compact?: boolean;
  value?: WorkStorage;
  onValue?: (value: WorkStorage) => void;
  /** What the person said; otherwise how many computers are connected. */
  computers?: Computers;
}) {
  const { isAuthenticated } = useConvexAuth();
  const { storeId } = useDeviceState();
  const settings = useQuery(api.deviceWorks.settings, isAuthenticated ? (storeId ? { storeId } : {}) : "skip");
  const availability = useBridgeAvailability();
  const choose = useMutation(api.deviceWorks.choose);
  const deleteBackups = useMutation(api.deviceWorks.deleteBackups);
  const sayComputers = useMutation(api.deviceWorks.sayComputers);
  // The choice being confirmed: a switch holds for a week, so it is never made by one click.
  const [asked, setAsked] = useState<WorkStorage | null>(null);
  const [switching, setSwitching] = useState(false);
  const onDevices = usePathname()?.startsWith(DEVICES_HREF) ?? false;
  const unavailable = onDevices ? bridgeUnavailableHere(availability) : bridgeUnavailableReason(availability);
  // A closed or broken app never changes what was chosen, or stands in for a choice.
  const value: WorkStorage = held ?? (settings?.storage as WorkStorage | null) ?? "device_only";
  // Setup is asking: nothing looks chosen before they have.
  const asking = useSetupScene().on && !held && !settings?.storage;
  // What they said after setup holds until they say otherwise; before that, how many computers are connected.
  const computersSaid: Computers = computers ?? settings?.computers ?? (settings?.severalDevices ? "several" : "one");
  const recommended = RECOMMENDED[computersSaid];
  const lockedUntil = onValue ? null : workStorageLockedUntil(settings?.storageChangedAt);
  const lockWords = lockedUntil ? `You can change this again on ${longDay(lockedUntil)}.` : null;
  const save = async (next: WorkStorage) => {
    setSwitching(true);
    try {
      await choose({ storage: next, ...(storeId ? { storeId } : {}) });
      if (next === "device_only" && settings?.lastBackupAt) await deleteBackups({});
    } catch (error) {
      toast.error(humanizePublicFailure(error));
    } finally {
      setSwitching(false);
      setAsked(null);
    }
  };
  const pick = (next: WorkStorage) => {
    if (onValue) return onValue(next);
    if (next === value && settings?.storage) return;
    // The first choice ever made is free to change; every switch after it is confirmed and holds a week.
    if (!settings?.storage) return void save(next);
    if (lockedUntil) return;
    setAsked(next);
  };
  const askedLabel = asked ? CHOICES.find((choice) => choice.value === asked)!.label : "";
  const dropsBackups = asked === "device_only" && Boolean(settings?.lastBackupAt);
  return (
    <section aria-labelledby="work-home" className={compact ? undefined : "device-slip"} data-work-home>
      {compact ? null : (
        <>
          <h2 id="work-home" className="device-slip-heading">
            Where your artifacts are kept
          </h2>
          <div className="device-slip-about work-home-about">
            <span>It looks and works the same either way. Recommended for someone using</span>
            <SelectField
              size="sm"
              ariaLabel="How many computers you use Spectra on"
              value={computersSaid}
              options={COMPUTER_ANSWERS}
              onChange={(answer: string) =>
                void sayComputers({ computers: answer as Computers }).catch((error) => toast.error(humanizePublicFailure(error)))
              }
            />
          </div>
        </>
      )}
      <div role="radiogroup" aria-label="Where your artifacts are kept" className={compact ? "space-y-2" : "work-home-grid mt-4"}>
        {CHOICES.map((choice) => (
          <ChoiceCard
            key={choice.value}
            choice={choice}
            selected={!asking && value === choice.value}
            recommended={recommended === choice.value}
            backupEveryHours={settings?.backupEveryHours}
            unavailable={
              lockedUntil && value !== choice.value
                ? lockWords
                : choice.value === "cloud" || availability !== "not-installed"
                  ? null
                  : unavailable
            }
            onChoose={() => pick(choice.value)}
          />
        ))}
      </div>
      {lockWords && !compact ? (
        <p className="work-home-lock text-caption leading-5" role="note">
          {lockWords} A switch holds for {WORK_STORAGE_LOCK_DAYS} days so your library isn&apos;t moved back and forth.
        </p>
      ) : null}
      {unavailable && !compact ? (
        <p className="mt-3 text-caption leading-5 text-[var(--text-secondary)]">
          {unavailable}
          {value !== "cloud" && availability !== "not-installed"
            ? value === "device_only"
              ? " Nothing on it is put online meanwhile, and Spectra asks before keeping a new artifact anywhere else."
              : " Nothing on it is put online meanwhile. New artifacts are kept online until it is back, then move here."
            : null}
          {onDevices ? null : (
            <>
              {" "}
              <Link href={DEVICES_HREF} className="underline underline-offset-2">
                Open Devices
              </Link>
            </>
          )}
        </p>
      ) : null}
      {value === "device_only" && !compact ? (
        <p className="mt-3 text-caption leading-5 text-[var(--text-secondary)]">
          An artifact&apos;s name stays in your account so your Library can list it, and anything you ask the AI about still goes to the AI.
        </p>
      ) : null}
      {compact ? null : (
        <>
          {value === "device_backup" && settings && !unavailable ? <BackupControls settings={settings} /> : null}
          {!unavailable && settings?.storage ? <MoveWorks storage={value} /> : null}
          {!unavailable ? <BringBackBackup /> : null}
        </>
      )}
      <ConfirmDialog
        open={Boolean(asked)}
        pending={switching}
        destructive={dropsBackups}
        title={`Switch to “${askedLabel}”?`}
        detail={
          asked
            ? [
                asked === "cloud"
                  ? "Your artifacts on this computer start moving online once you confirm."
                  : value === "cloud"
                    ? "Your artifacts online start moving to this computer once you confirm."
                    : asked === "device_backup"
                      ? "Nothing moves: a copy of this computer's artifacts is saved online from now on."
                      : "Nothing moves: your artifacts stay on this computer.",
                dropsBackups ? "The backups already saved online are deleted, so if this computer is lost, so are they." : "",
                `You can't change this again for ${WORK_STORAGE_LOCK_DAYS} days, until ${longDay(Date.now() + WORK_STORAGE_LOCK_DAYS * 86_400_000)}.`,
              ]
                .filter(Boolean)
                .join(" ")
            : ""
        }
        confirmLabel={dropsBackups ? "Switch and delete backups" : "Switch"}
        onCancel={() => setAsked(null)}
        onConfirm={() => {
          if (asked) void save(asked);
        }}
      />
    </section>
  );
}
