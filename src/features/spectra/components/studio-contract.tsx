"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { CommandExecutionResult, CompatibilityProfile, FidelityClass } from "../commands/types";
import {
  availableWorkModes,
  getWorkDefinition,
  workCan,
  type WorkCapability,
  type WorkModeDefinition,
  type WorkResponsiveContract,
  type WorkSharingRole,
  type WorkType,
} from "../work/registry";

/* ------------------------------------------------------------------ *
 * The studio contract
 *
 * One artifact shell holds identity, banners, sync truth, inspectors and
 * the scroll container. A studio renders the work itself and nothing else.
 * Everything a studio needs from the shell arrives through this contract, so
 * a type cannot quietly re-derive permissions, re-invent a mode list, or
 * decide on its own that a side panel is read-only.
 * ------------------------------------------------------------------ */

/** The four inspectors that survived. Everything else is a workbar action. */
export type StudioInspectorPanel =
  | "history"
  | "comments"
  | "references"
  | "details";

/**
 * Density is measured from the pane the studio occupies, never the window.
 * A studio in an 850px panel inside a 1440px display is `tight`.
 *   comfortable  ≥ the type's preferred inline size
 *   compact      between minimum and preferred: labels start shedding
 *   tight        at or below the type's minimum: essentials only
 */
export type StudioDensity = "comfortable" | "compact" | "tight";

export type StudioSyncState =
  | "live"
  | "saving"
  | "saved"
  | "pending"
  | "offline"
  | "read_only"
  | "error";

export type StudioContract = {
  artifactId: string;
  type: WorkType;
  /** The viewer's role here, resolved once by the shell from permissions. */
  role: WorkSharingRole;
  /**
   * Registry truth. A workbar action with `requires` is filtered by this, so
   * an action the viewer cannot perform is absent rather than inert.
   */
  can: (capability: WorkCapability) => boolean;
  /** Modes the viewer may actually enter, already capability-filtered. */
  modes: readonly WorkModeDefinition[];
  /**
   * Read-only means the viewer genuinely lacks `edit`. It is never a
   * consequence of surface or width: compact panes and right-hand panels edit
   * (CANON D1/D4).
   */
  readOnly: boolean;
  /** How the studio is mounted. Affects layout only, never capability. */
  surface: "full" | "panel";
  sync: { state: StudioSyncState; label: string };
  responsive: WorkResponsiveContract;
  density: StudioDensity;
  compatibilityProfile: CompatibilityProfile;
  fidelity: Readonly<Record<string, FidelityClass>>;
  /** Optional app-level semantic dispatcher supplied by the shell. */
  executeApplicationCommand?: (commandId: string, params: unknown) => void | Promise<void | CommandExecutionResult>;
  /** The shell's docked inspectors. A studio opens them, never rebuilds them. */
  inspector: {
    open: StudioInspectorPanel | null;
    show: (panel: StudioInspectorPanel) => void;
    hide: () => void;
  };
  /**
   * The shell's content undo, for studios with no editor history of their own
   * (quiz, flashcards, plan, timetable). Absent when the viewer cannot edit.
   */
  history?: StudioContentHistory;
};

export type StudioContentHistory = {
  canUndo: boolean;
  canRedo: boolean;
  step: (direction: "undo" | "redo") => void;
};

const StudioContractContext = createContext<StudioContract | null>(null);

export function StudioContractProvider({
  value,
  children,
}: {
  value: StudioContract;
  children: ReactNode;
}) {
  return (
    <StudioContractContext.Provider value={value}>
      {children}
    </StudioContractContext.Provider>
  );
}

/**
 * Throws when a studio renders outside the shell. That is deliberate: the
 * failure mode we are removing is a studio that silently supplies its own
 * answers for permissions, modes and width. A missing contract has to be loud.
 */
export function useStudioContract(): StudioContract {
  const contract = useContext(StudioContractContext);
  if (!contract)
    throw new Error(
      "useStudioContract must be used inside the artifact shell. Render this studio through ArtifactStudio, or wrap it in StudioContractProvider.",
    );
  return contract;
}

export function useOptionalStudioContract(): StudioContract | null {
  return useContext(StudioContractContext);
}

/** Builds the contract from registry truth. The shell's single source. */
export function useStudioContractValue({
  artifactId,
  type,
  role,
  surface,
  sync,
  density,
  inspector,
  compatibilityProfile = "spectra-native",
  fidelity = { artifact: "NATIVE" },
  executeApplicationCommand,
  history,
}: {
  artifactId: string;
  type: WorkType;
  role: WorkSharingRole;
  surface: "full" | "panel";
  sync: { state: StudioSyncState; label: string };
  density: StudioDensity;
  inspector: StudioContract["inspector"];
  compatibilityProfile?: CompatibilityProfile;
  fidelity?: Readonly<Record<string, FidelityClass>>;
  executeApplicationCommand?: StudioContract["executeApplicationCommand"];
  history?: StudioContentHistory;
}): StudioContract {
  return useMemo(() => {
    const definition = getWorkDefinition(type);
    return {
      artifactId,
      type,
      role,
      can: (capability: WorkCapability) => workCan(type, role, capability),
      modes: availableWorkModes(type, role),
      readOnly: !workCan(type, role, "edit"),
      surface,
      sync,
      responsive: definition.responsive,
      density,
      compatibilityProfile,
      fidelity,
      ...(executeApplicationCommand ? { executeApplicationCommand } : {}),
      inspector,
      ...(history ? { history } : {}),
    };
  }, [artifactId, compatibilityProfile, density, executeApplicationCommand, fidelity, history, inspector, role, surface, sync, type]);
}
