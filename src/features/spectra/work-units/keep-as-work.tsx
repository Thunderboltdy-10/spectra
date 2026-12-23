"use client";

import { useState } from "react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Icon } from "@/components/icons";
import type { SetWork } from "../panes/library-sets";
import { nameWork, showOverview } from "./open-work";
import { layoutOnScreen } from "./use-arrangement";
import { suggestWorkName, useWorkUnitActions } from "./use-work-units";

/** On things side by side that are nobody's work yet: makes them one, as they stand. */
export function KeepAsWork({ artifacts, onKept }: { artifacts: readonly SetWork[]; onKept: (unit: { id: string; title: string }) => void }) {
  const { start } = useWorkUnitActions();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="work-bar-add"
      title="Keep these together, to come back to as they are"
      onClick={async () => {
        setBusy(true);
        const layout = layoutOnScreen();
        const unit = await start({
          title: suggestWorkName(artifacts.map(({ title }) => title)),
          artifacts,
          arrangement: { open: artifacts.map(({ id }) => id as Id<"spectraArtifacts">), ...(layout ? { layout } : {}) },
        });
        setBusy(false);
        if (!unit) return;
        const id = String(unit.workUnitId);
        onKept({ id, title: unit.title });
        showOverview(id, true);
        nameWork(id);
      }}
    >
      <Icon name="add" size={14} />
      Keep as work
    </button>
  );
}
