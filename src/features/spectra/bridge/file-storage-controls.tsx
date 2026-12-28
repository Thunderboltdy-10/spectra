"use client";

import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { useCalmQuery } from "../data/use-calm-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { humanizePublicFailure } from "./humanize";
import { mountsForConnectedDevice } from "./mount-selection";
import { useBridgeHealth } from "./use-bridge";
import { AboutAction, AboutRow } from "../components/about-row";
import { StorageToggleGroup } from "./storage-toggle-group";
import NextLink from "next/link";
import { SelectField } from "@/components/ui/select";
import {
  STORAGE_TOGGLES,
  isProtectedOriginalPreset,
  policyPresetFromToggles,
  storageChoiceFromPreset,
  type StorageChoice,
} from "./sync-toggles";
import { isOneNoteFormat, isSyncableNativeFormat } from "../../../../shared/native-formats";
import { readConvexError } from "../../../../shared/convex-error.mjs";

/**
 * Item-level storage and the Read-don't-change switch. Resource files and
 * native Office studios share this so a linked Word/Excel/PowerPoint surface
 * can turn the original read-only the same way a resource file can.
 */
export function FileStorageControls({
  artifactId,
  artifactTitle,
  embedded = false,
  row = false,
}: {
  artifactId: string;
  artifactTitle: string;
  embedded?: boolean;
  /** One line of an artifact's About: where it is stored, and Change. */
  row?: boolean;
}) {
  const [changing, setChanging] = useState(false);
  const truth = useCalmQuery(
    api.replicas.forWork,
    useAuthedArgs({
      workId: artifactId as never,
    }),
  );
  const effectivePolicy = useQuery(
    api.syncPolicy.effective,
    useAuthedArgs({
      itemId: artifactId,
    }),
  );
  const strategyTransition = useQuery(
    api.replicas.strategyTransitionForWork,
    useAuthedArgs({
      workId: artifactId as never,
    }),
  );
  const activeMounts = useQuery(api.bridge.activeMounts, useAuthedArgs({}));
  const bridge = useBridgeHealth();
  const currentDeviceMounts = mountsForConnectedDevice(
    activeMounts,
    bridge.status,
    bridge.state === "connected",
  );
  const transitionStorageStrategy = useMutation(
    api.replicas.transitionStorageStrategy,
  );
  const revertPolicy = useMutation(api.syncPolicy.revert);
  const [strategyBusy, setStrategyBusy] = useState(false);
  const [openError, setOpenError] = useState<string>();
  const [selectedMountId, setSelectedMountId] = useState("");
  const hasLocalCopy = Boolean(
    truth?.replicas.some((replica) => replica.kind === "local" && replica.state !== "unavailable"),
  );
  // Where the copies are is what is said, unless this one was chosen apart:
  // an account's default says nothing about a work that has no file.
  const policyPreset = effectivePolicy?.preset;
  const chosenHere = effectivePolicy?.source.kind === "item";
  const currentPreset =
    policyPreset && (chosenHere || policyPreset === "device" || policyPreset === "linked")
      ? policyPreset
      : hasLocalCopy ? "both" : "spectra";
  const opensHere = Boolean(truth?.replicas.some((replica) => isSyncableNativeFormat(replica.nativeFormat)));
  const oneNote = Boolean(truth?.replicas.some((replica) => isOneNoteFormat(replica.nativeFormat)));
  const shownChoice = opensHere && currentPreset === "linked" ? "both" : storageChoiceFromPreset(currentPreset);
  const writesOff = hasLocalCopy && currentPreset === "both" && Boolean(effectivePolicy) &&
    effectivePolicy!.contentDirection !== "bidirectional" && effectivePolicy!.contentDirection !== "spectra-to-local";
  // What Spectra opens and edits is always kept in Spectra as well.
  // OneNote notebooks never move into Spectra: they stay in OneNote here.
  const choices = STORAGE_TOGGLES.map((toggle) => toggle.choice).filter((choice) =>
    oneNote ? choice !== "spectra" || currentPreset === "spectra" : !opensHere || choice !== "device" || currentPreset === "device",
  );

  useEffect(() => {
    if (currentDeviceMounts.some((mount) => mount._id === selectedMountId))
      return;
    setSelectedMountId(
      currentDeviceMounts.length === 1 ? currentDeviceMounts[0]!._id : "",
    );
  }, [currentDeviceMounts, selectedMountId]);

  if (!truth || truth.replicas.length === 0) return null;

  const transitionPreview = strategyTransition?.preview as
    | {
        pendingWork?: {
          state?: string;
          localResourceId?: string;
          relativePath?: string;
        };
        current?: {
          cloud?: { state?: string; contentHash?: string };
          locals?: Array<{
            copyRole?: string;
            localResourceId?: string;
            path?: string;
            state?: string;
            availability?: string;
            unavailableReason?: string;
          }>;
        };
      }
    | undefined;

  async function changeStorageStrategy(
    choice: StorageChoice,
    protectedOriginal = isProtectedOriginalPreset(
      effectivePolicy?.preset ?? currentPreset,
    ),
  ) {
    const toPreset = policyPresetFromToggles(choice, protectedOriginal);
    if (toPreset === currentPreset && !writesOff) return;
    const targetMount =
      currentDeviceMounts.find((mount) => mount._id === selectedMountId) ??
      (currentDeviceMounts.length === 1 ? currentDeviceMounts[0] : undefined);
    if (toPreset !== "spectra" && !hasLocalCopy && !targetMount) {
      setOpenError(
        currentDeviceMounts.length > 1
          ? "Choose the folder for this computer below before keeping a local copy."
          : "Connect this computer and add a folder on Devices before keeping a local copy.",
      );
      return;
    }
    setStrategyBusy(true);
    setOpenError(undefined);
    try {
      await transitionStorageStrategy({
        workId: artifactId as never,
        toPreset,
        ...(toPreset !== "spectra" &&
        !hasLocalCopy &&
        targetMount
          ? { mountId: targetMount._id, relativePath: artifactTitle }
          : {}),
      });
    } catch (error) {
      setOpenError(
        readConvexError(error).message ||
          "This couldn't be changed just now. No file was removed. Try again in a moment.",
      );
    } finally {
      setStrategyBusy(false);
    }
  }

  const controls = (
    <>
      <p className="mt-1 text-micro leading-5 text-[var(--text-secondary)]">
        Changing this keeps the same artifact. If Spectra stops using a copy
        on this computer, the file stays on disk.
      </p>
      <div className="mt-3">
        <StorageToggleGroup
          value={writesOff ? null : shownChoice}
          choices={choices}
          oneNote={oneNote}
          hasLocalCopy={hasLocalCopy}
          protectedOriginal={isProtectedOriginalPreset(currentPreset)}
          showProtected
          disabled={strategyBusy}
          onChange={(choice) => void changeStorageStrategy(choice)}
          onProtectedChange={(next) =>
            void changeStorageStrategy(
              shownChoice,
              next,
            )
          }
        />
      </div>
      {!hasLocalCopy && currentDeviceMounts.length > 1 ? (
        <div className="mt-3">
          <SelectField
            label="Folder on this computer"
            value={selectedMountId}
            onChange={setSelectedMountId}
            options={currentDeviceMounts.map((mount) => ({
              value: mount._id,
              label: mount.rootLabel,
            }))}
            placeholder="Choose a folder"
          />
        </div>
      ) : null}
      {writesOff ? (
        <p className="mt-2 text-micro leading-5 text-[var(--text-secondary)]">
          Your edits here don&apos;t reach {oneNote ? "OneNote" : "the file on your computer"}. Choose Both to send them, or{" "}
          <NextLink href="/connections/computers?tab=settings" className="font-medium text-[var(--text-primary)] underline underline-offset-2">
            turn it on for everything
          </NextLink>
          .
        </p>
      ) : null}
      {chosenHere ? (
        <button
          type="button"
          className="mt-2 text-micro font-medium text-[var(--text-primary)]"
          onClick={() =>
            void revertPolicy({
              scopeKind: "item",
              scopeId: artifactId,
              idempotencyKey: `revert:${artifactId}:${Date.now()}`,
            })
          }
        >
          Use the account default
        </button>
      ) : null}
      {strategyTransition?.state === "pending" ? (
        <div className="mt-2 space-y-1 text-micro text-[var(--text-secondary)]">
          <p>
            {transitionPreview?.pendingWork?.relativePath
              ? `Saving it as ${transitionPreview.pendingWork.relativePath}.`
              : "Moving it between Spectra and this computer."}{" "}
            You can keep working.
          </p>
        </div>
      ) : strategyTransition?.state === "failed" ? (
        <p
          className="mt-2 text-micro text-[var(--danger)]"
          role="alert"
        >
          {humanizePublicFailure(
            strategyTransition.errorCode ?? "strategy-transition-failed",
          )}
        </p>
      ) : strategyTransition?.state === "conflicted" ? (
        <p className="mt-2 text-micro text-[var(--danger)]" role="alert">
          The file changed while this was happening, so nothing was moved or deleted. Try again.
        </p>
      ) : null}
      {openError ? (
        <p className="mt-2 text-micro text-[var(--danger)]" role="alert">
          {humanizePublicFailure(openError)}
        </p>
      ) : null}
    </>
  );
  if (row)
    return (
      <AboutRow
        glyph="computer"
        label="How this file is stored"
        action={
          <AboutAction expanded={changing} onPress={() => setChanging((value) => !value)}>
            {changing ? "Done" : "Change"}
          </AboutAction>
        }
        below={changing ? controls : null}
      >
        {writesOff ? "Edits here don't reach the file" : STORED[shownChoice](oneNote)}
        {isProtectedOriginalPreset(currentPreset) ? <span className="about-row-more">Spectra only reads it</span> : null}
        {!changing && (openError || strategyTransition?.state === "failed" || strategyTransition?.state === "conflicted") ? <span className="about-row-more">The last change didn&apos;t finish</span> : null}
      </AboutRow>
    );
  return (
    <div {...(embedded ? { "data-spectra-card": "side", "data-side-card-title": "how-this-file-is-stored", className: "p-4" } : {})}>
      <h2 className={embedded ? "mb-3 text-micro font-semibold text-[var(--text-tertiary)]" : "text-caption font-semibold text-[var(--text-primary)]"}>
        How this file is stored
      </h2>
      {controls}
    </div>
  );
}

/** Where the copies are, in a few words. */
const STORED: Record<StorageChoice, (oneNote: boolean) => string> = {
  spectra: () => "Stored in Spectra",
  both: (oneNote) => (oneNote ? "In Spectra and in OneNote" : "In Spectra and on your computer"),
  device: (oneNote) => (oneNote ? "In OneNote on your computer" : "Only on your computer"),
};
