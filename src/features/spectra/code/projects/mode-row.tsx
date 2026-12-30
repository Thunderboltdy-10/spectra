"use client";

import { readPermissions } from "../../../../../shared/permissions";
import { IslandMenuRow, MenuAction, MenuChoices, MenuLine } from "../../island/menu-rows";
import { useSpectraPreferences } from "../../settings/preference-store";
import { projectWays, type ProjectWay } from "./modes";
import type { CodeMode } from "./protocol";
import { useRules } from "./use-rules";

/** How freely the project's chat works, by the names of Settings, and what it was told not to ask again. */
export function ModeRow({ projectId, on, mode, onMode }: { projectId: string; /** The other computer it is on, by name. */ on?: string; mode: CodeMode; onMode: (mode: CodeMode) => void }) {
  const { rules, busy, look, forget, neverAsk } = useRules(projectId);
  const { preferences } = useSpectraPreferences();
  const { ways, way } = projectWays(readPermissions(preferences.ai), mode, rules);
  const choose = async (next: ProjectWay) => {
    if (next === way.value) return;
    // The computer asks in its own window; a no there leaves everything as it was.
    if (next === "full" && !rules?.neverAsk && !(await neverAsk(true))) return;
    if (next !== "full" && rules?.neverAsk) await neverAsk(false);
    const wanted: CodeMode = next === "careful" ? "ask" : next === "plan" ? "plan" : "edits";
    if (wanted !== mode) onMode(wanted);
  };
  // Full access is given at the computer itself, never from another device.
  const there = (value: ProjectWay) => on !== undefined && value === "full" && way.value !== "full" && !rules?.neverAsk;
  return (
    <IslandMenuRow order={4} name="Permissions" value={way.label} loud={way.value === "full"} onOpen={() => void look()} panel={(done) => (
      <>
        <MenuChoices label="Permissions" value={way.value} options={ways.map((one) => ({ value: one.value, label: one.label, about: there(one.value) ? `Turn it on at ${on} itself.` : one.about, disabled: busy || there(one.value) }))} onChoose={(next) => {
          done();
          void choose(next);
        }} />
        {rules?.kept.length ? (
          <>
            <MenuLine />
            <p className="island-menu-heading">Not asked any more</p>
            <div className="grid max-h-40 gap-0.5 overflow-y-auto">
              {rules.kept.map((one) => <MenuAction key={one.key} label={one.label} name={`Ask again: ${one.label}`} beside="Ask again" disabled={busy} onPress={() => void forget(one.key)} />)}
            </div>
          </>
        ) : null}
      </>
    )} />
  );
}
