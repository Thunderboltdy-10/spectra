"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { CODE_AVAILABLE } from "../../code/projects/available";
import { askCode, type CodeDevice } from "../../code/projects/protocol";
import { sentence } from "../../code/projects/words";
import { formatRelativeTime } from "../../components/spectra-view-model";
import type { SpectraPreferences } from "../schema";
import {
  CUSTOM_WORDS,
  FIXED,
  PERMISSION_ROWS,
  PROFILE_WORDS,
  ROWS,
  ROW_GROUPS,
  changedRows,
  needsYesOnComputer,
  profileShown,
  readPermissions,
  storeProfile,
  storeRow,
  type FixedAction,
  type PermissionRow,
  type RowAnswer,
} from "../../../../../shared/permissions";
import { ProfileChoice } from "./profile-choice";
import { RanByItself } from "./ran-by-itself";
import { SelectRow, SettingGroup, SettingRow } from "./setting-rows";

/*
 * Settings, Permissions: three profiles, then the single rows behind them, all
 * from the one table (shared/permissions.ts). Only the person changes these:
 * the AI's settings command refuses any patch that touches them.
 */

const ANSWERS: ReadonlyArray<{ value: RowAnswer; label: string }> = [
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask first" },
  { value: "off", label: "Off" },
];

const GROUPS = ROW_GROUPS.filter((group) => group.id !== "code" || CODE_AVAILABLE);
const FIXED_ROWS = Object.entries(FIXED) as Array<[FixedAction, (typeof FIXED)[FixedAction]]>;

export function PermissionSettings({ p, update }: { p: SpectraPreferences["ai"]; update: (patch: Partial<SpectraPreferences["ai"]>) => void }) {
  const permissions = readPermissions(p);
  const shown = profileShown(permissions);
  const own = changedRows(permissions).length;
  const from = PROFILE_WORDS[permissions.profile].label;
  const row = (id: PermissionRow) => {
    const { label, about, onlyFull } = ROWS[id];
    if (onlyFull && permissions.profile !== "full") return <SettingRow key={id} label={label} description={about} control={<Fixed>Only with Full access</Fixed>} />;
    return <SelectRow key={id} label={label} description={about} value={permissions.rows[id]} options={ANSWERS} onChange={(answer) => update(storeRow(permissions, id, answer as RowAnswer))} />;
  };
  return (
    <div className="space-y-10">
      <section data-setting-group aria-labelledby="permission-profiles">
        <header>
          <h2 id="permission-profiles" className="font-display text-heading font-semibold text-[var(--text-primary)]">How freely an AI works for you</h2>
          <p className="mt-1 max-w-2xl text-caption leading-5 text-[var(--text-secondary)]">
            The same for Spectra&apos;s own AI, Codex and Claude, their helpers and your schedules. No AI can change it.
          </p>
        </header>
        <div className="mt-4">
          <ProfileChoice value={shown} onChoose={(profile) => update(storeProfile(profile))} />
        </div>
        {shown ? null : (
          <div className="work-home-footer" role="status">
            <span className="min-w-0 text-caption text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">{CUSTOM_WORDS.label}.</span> {from}, with {own === 1 ? "one choice" : `${own} choices`} of your own below.
            </span>
            <Button size="sm" variant="secondary" onClick={() => update(storeProfile(permissions.profile))}>Back to {from}</Button>
          </div>
        )}
        {permissions.profile === "full" ? (
          <p className="work-home-lock text-caption leading-5" role="note">
            Full access is on. An AI can delete for good, share and publish without asking you.
          </p>
        ) : null}
        {needsYesOnComputer(permissions) && CODE_AVAILABLE ? <OnThisComputer full={permissions.profile === "full"} /> : null}
        {CODE_AVAILABLE ? <LetInHere /> : null}
      </section>
      {GROUPS.map((group) => (
        <SettingGroup key={group.id} title={group.title} description={group.about}>
          {PERMISSION_ROWS.filter((id) => ROWS[id].group === group.id).map(row)}
        </SettingGroup>
      ))}
      <SettingGroup title="Always so" description="Whatever you choose above, also with Full access.">
        {FIXED_ROWS.map(([id, fixed]) => (
          <SettingRow key={id} label={fixed.label} description={fixed.about} control={<Fixed>{fixed.is === "held" ? "Waits for you" : "Never"}</Fixed>} />
        ))}
      </SettingGroup>
      <RanByItself />
    </div>
  );
}

const Fixed = ({ children }: { children: string }) => <span className="text-caption text-[var(--text-tertiary)]">{children}</span>;

/**
 * More than Balanced on a computer also needs a yes in the desktop app's own
 * window there, so nothing on a web page can turn it on by itself. Until then
 * Codex and Claude work there as Balanced. Nothing shows with an app that can't say.
 */
function OnThisComputer({ full }: { full: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const look = useCallback(() => askCode("full-access", {}).then((got) => setOn(typeof got?.on === "boolean" ? got.on : null), () => setOn(null)), []);
  useEffect(() => void look(), [look]);
  if (on === null) return null;
  const say = async (next: boolean) => {
    setBusy(true);
    await askCode("full-access", { on: next }).then((got) => setOn(got.on), (error: unknown) => toast.error("That couldn’t be changed", { description: sentence(error) }));
    setBusy(false);
  };
  return (
    <div className="work-home-footer">
      <span className="min-w-0 text-caption text-[var(--text-secondary)]">
        {on ? (full ? "Codex and Claude have Full access on this computer." : "Codex and Claude work by your choices on this computer.") : busy ? "Answer in the window Spectra for desktop opened." : "On this computer, Codex and Claude work as Balanced until you confirm it here."}
      </span>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void say(!on)}>{on ? "Stop on this computer" : "Confirm on this computer"}</Button>
    </div>
  );
}

/** Phones and other computers that were let in here, to work in the projects. Taken out, one is out at once. */
function LetInHere() {
  const [devices, setDevices] = useState<readonly CodeDevice[]>([]);
  const [out, setOut] = useState<string | null>(null);
  // An older desktop app knows of none.
  useEffect(() => void askCode("devices", {}).then((got) => setDevices(got.devices ?? []), () => undefined), []);
  if (!devices.length) return null;
  const forget = async (id: string) => {
    setOut(id);
    await askCode("forget-device", { id }).then((got) => setDevices(got.devices), (error: unknown) => toast.error("It couldn’t be taken out", { description: sentence(error) }));
    setOut(null);
  };
  return (
    <div className="grid gap-1 pt-3">
      <h4 className="text-ui font-medium">Devices let in on this computer</h4>
      <p className="text-caption text-[var(--text-secondary)]">They can write to the AI in your projects, change files and start things here, while you’re signed in on them.</p>
      <ul>
        {devices.map((one) => (
          <li key={one.id} className="flex min-h-10 items-center gap-3">
            <span className="min-w-0 flex-1 truncate text-ui">{one.name}</span>
            <span className="text-caption text-[var(--text-tertiary)]">Last here {formatRelativeTime(one.seen)}</span>
            <Button size="sm" variant="ghost" disabled={out !== null} aria-label={`Take ${one.name} out`} onClick={() => void forget(one.id)}>Take it out</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
