"use client";

import { useMemo, useState } from "react";
import type { BridgeNotebook, BridgeNotebookContents } from "../../bridge/client";
import { BRIDGE_OUTDATED } from "../../bridge/client";
import { OnenoteNotebooks, type OnenoteBridge } from "../onenote-notebooks";

const SCENARIOS = ["open", "closed", "empty", "slow", "outdated", "whole only"] as const;
type Scenario = (typeof SCENARIOS)[number];

const NOTEBOOKS: BridgeNotebook[] = [
  { id: "nb-1", name: "Biology HL", cloud: true, synced: true, part: "1 section and 2 pages" },
  { id: "nb-2", name: "Chemistry Year 12, shared class notebook", cloud: true, synced: false },
  { id: "nb-3", name: "Scratch", cloud: false, synced: false },
];

const page = (id: string, title: string, subpages = 0) => ({ id, title, subpages, changed: "" });
const CONTENTS: BridgeNotebookContents = {
  synced: true,
  choice: { sections: ["s-1"], pages: ["p-5", "p-6"] },
  sections: [
    { id: "s-1", name: "Cells", groups: ["Unit 1"], readable: true, pages: [page("p-1", "Membranes", 2), page("p-2", "Osmosis"), page("p-3", "Active transport")] },
    { id: "s-2", name: "Genetics", groups: ["Unit 1"], readable: true, pages: [page("p-4", "Meiosis"), page("p-5", "Inheritance", 1), page("p-6", "Genetic crosses")] },
    { id: "s-3", name: "Ecology", groups: ["Unit 2"], readable: true, pages: [page("p-7", "Food webs")] },
    { id: "s-4", name: "Teacher only", groups: ["Unit 2"], readable: false, pages: [] },
  ],
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A pretend Bridge: the scenario picks what OneNote on "this computer" answers. */
function pretendBridge(scenario: Scenario): OnenoteBridge {
  let running = scenario !== "closed";
  return {
    async notebooks(start) {
      await wait(scenario === "slow" ? 2400 : 450);
      if (scenario === "outdated") throw new Error(BRIDGE_OUTDATED);
      if (start) running = true;
      return { running, notebooks: running && scenario !== "empty" ? NOTEBOOKS : [] };
    },
    async contents(notebookId) {
      await wait(scenario === "slow" ? 2400 : 450);
      if (scenario === "whole only") throw new Error(BRIDGE_OUTDATED);
      return notebookId === "nb-1" ? CONTENTS : { ...CONTENTS, synced: false, choice: null };
    },
    async select() {
      await wait(700);
      return "grant";
    },
    async openLink() {
      await wait(900);
    },
  };
}

export function NotebooksLab() {
  const [scenario, setScenario] = useState<Scenario>("open");
  const bridge = useMemo(() => pretendBridge(scenario), [scenario]);

  return (
    <main className="min-h-dvh bg-[var(--bg-desk)] px-4 py-6 sm:px-10">
      <div className="mx-auto max-w-[620px] space-y-4">
        <label className="flex items-center gap-2 text-caption text-[var(--text-secondary)]">
          OneNote answers
          <select value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)}>
            {SCENARIOS.map((entry) => (
              <option key={entry}>{entry}</option>
            ))}
          </select>
        </label>
        <div className="rounded-surface border border-[var(--border-default)] bg-[var(--bg-elevated)] p-6">
          <OnenoteNotebooks key={scenario} bridge={bridge} />
        </div>
      </div>
    </main>
  );
}
