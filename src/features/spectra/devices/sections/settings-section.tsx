"use client";

import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../../convex/_generated/api";
import { BRIDGE_EXCLUSION_CHOICES, bridgeExclusionGlobs, type StructureMode } from "../../../../../shared/sync-policy";
import type { NativeWrites } from "../devices-model";
import { useHub } from "../hub-context";
import { NativeWritesChoice } from "../native-writes-choice";
import { FindHereChoice } from "../find-here-choice";
import { NewFilesChoice } from "../new-files-choice";
import { WorkHomeChoice } from "../work-home-choice";

const STRUCTURE_CHOICES: Array<{ value: "independent" | "mirror" | "ask"; label: string; about: string }> = [
  { value: "independent", label: "Leave the computer as it is", about: "Moving or renaming in Spectra changes Spectra only." },
  { value: "mirror", label: "Do the same on the computer", about: "The file moves or is renamed in its folder there too." },
  { value: "ask", label: "Ask me each time", about: "It waits in Needs you with a button either way." },
];

/*
 * Settings (PLAN.md): each a plain question with its choices, the
 * recommended one first. They apply to every computer; a folder's own
 * Details can set it differently.
 */
export function SettingsSection({
  nativeWrites,
  policyReady,
  onNativeWrites,
  newFilesOn,
  onNewFiles,
}: {
  nativeWrites: NativeWrites;
  policyReady: boolean;
  onNativeWrites: (choice: NativeWrites) => void;
  newFilesOn: boolean;
  onNewFiles: (on: boolean) => void;
}) {
  return (
    <div className="hub-settings">
      <div>
        <WorkHomeChoice />
      </div>
      <div>
        <h2 className="hub-heading">Syncing</h2>
        <FindHereChoice />
        <NewFilesChoice on={newFilesOn} disabled={!policyReady} onChange={onNewFiles} />
        <NativeWritesChoice value={nativeWrites} disabled={!policyReady} onChange={onNativeWrites} />
        <StructureChoice />
        <SkipChoice />
      </div>
    </div>
  );
}

function usePolicy() {
  const hub = useHub();
  const policy = useQuery(api.syncPolicy.effective, hub.isAuthenticated ? {} : "skip");
  const override = useMutation(api.syncPolicy.overrideAccount);
  async function save(patch: { structure?: StructureMode; excludeGlobs?: string[] }, said: string) {
    if (!policy) return;
    try {
      await override({
        values: {
          preset: policy.preset,
          contentDirection: policy.contentDirection,
          discovery: policy.discovery,
          structure: patch.structure ?? policy.structure,
          cloudContent: policy.cloudContent,
          includeGlobs: policy.includeGlobs,
          excludeGlobs: patch.excludeGlobs ?? policy.excludeGlobs,
          timing: policy.timing,
          protectedOriginal: policy.protectedOriginal,
          ...(policy.localMirrorGrantId ? { localMirrorGrantId: policy.localMirrorGrantId } : {}),
        },
        idempotencyKey: `devices:settings:${Date.now()}`,
      });
      hub.notify(said);
    } catch {
      hub.notify("Couldn't change that. Try again.");
    }
  }
  return { policy, save };
}

/** When something synced is moved or renamed in Spectra, what happens to it on the computer. */
function StructureChoice() {
  const { policy, save } = usePolicy();
  const structure = policy?.structure;
  const value = structure === "ask" ? "ask" : structure === "mirror-both" || structure === "mirror-to-disk" ? "mirror" : "independent";
  return (
    <section aria-labelledby="hub-structure" className="device-slip">
      <h2 id="hub-structure" className="device-slip-heading">
        When you move or rename in Spectra
      </h2>
      <p className="device-slip-about">What happens to the file on the computer it came from.</p>
      <div role="radiogroup" aria-labelledby="hub-structure" className="mt-4 space-y-1.5">
        {STRUCTURE_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            disabled={!policy}
            className="device-choice"
            onClick={() => {
              if (choice.value === value || !policy) return;
              const next: StructureMode =
                choice.value === "ask" ? "ask" : choice.value === "independent" ? "independent" : policy.discovery === "auto" ? "mirror-both" : "mirror-to-disk";
              void save({ structure: next }, choice.value === "ask" ? "Spectra asks before moving files on a computer." : choice.value === "mirror" ? "Moves in Spectra happen on the computer too." : "Moves in Spectra stay in Spectra.");
            }}
          >
            <span aria-hidden className="device-choice-dot" />
            <span className="min-w-0">
              <span className="block text-ui font-medium text-[var(--text-primary)]">{choice.label}</span>
              <span className="block text-caption leading-5 text-[var(--text-secondary)]">{choice.about}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Kinds of file left on the computer and out of Spectra. */
function SkipChoice() {
  const { policy, save } = usePolicy();
  const globs = new Set(policy?.excludeGlobs ?? []);
  return (
    <section aria-labelledby="hub-skip" className="device-slip">
      <h2 id="hub-skip" className="device-slip-heading">
        What to leave out
      </h2>
      <p className="device-slip-about">Spectra syncs supported files up to 100 MB. Ticked types are left out of automatic sync.</p>
      <div className="set-ticks">
        {BRIDGE_EXCLUSION_CHOICES.map((kind) => {
          const kindGlobs = bridgeExclusionGlobs(kind.extensions);
          const on = !policy || kindGlobs.every((glob) => globs.has(glob));
          return (
            <label key={kind.id} className="device-choice cursor-pointer" data-checkbox>
              <input
                type="checkbox"
                className="hub-tick"
                checked={on}
                disabled={!policy}
                onChange={() => {
                  const next = new Set(globs);
                  for (const glob of kindGlobs) {
                    if (on) next.delete(glob);
                    else next.add(glob);
                  }
                  void save({ excludeGlobs: [...next] }, on ? `${kind.label} removed from the exclusion list.` : `${kind.label} stay on the computer.`);
                }}
              />
              <span className="min-w-0">
                <span className="block text-ui font-medium text-[var(--text-primary)]">{kind.label}</span>
                <span className="block text-caption leading-5 text-[var(--text-secondary)]">{kind.about}</span>
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}
