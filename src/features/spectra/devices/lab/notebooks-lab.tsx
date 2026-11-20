"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import type { BridgeNotebook } from "../../bridge/client";
import { BRIDGE_OUTDATED } from "../../bridge/client";
import { OnenoteNotebooks, type OnenoteBridge } from "../onenote-notebooks";

const SCENARIOS = ["open", "closed", "empty", "slow", "outdated"] as const;
type Scenario = (typeof SCENARIOS)[number];

const NOTEBOOKS: BridgeNotebook[] = [
  { id: "nb-1", name: "Biology HL", cloud: true, synced: true },
  {
    id: "nb-2",
    name: "Chemistry Year 12 — shared class notebook",
    cloud: true,
    synced: false,
  },
  { id: "nb-3", name: "Scratch", cloud: false, synced: false },
];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A pretend Bridge: the scenario picks what OneNote on "this computer" answers. */
function pretendBridge(scenario: Scenario): OnenoteBridge {
  let running = scenario !== "closed";
  return {
    async notebooks(start) {
      await wait(scenario === "slow" ? 2400 : 450);
      if (scenario === "outdated") throw new Error(BRIDGE_OUTDATED);
      if (start) running = true;
      return {
        running,
        notebooks: running && scenario !== "empty" ? NOTEBOOKS : [],
      };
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
  const [picking, setPicking] = useState(true);
  const bridge = useMemo(() => pretendBridge(scenario), [scenario]);

  return (
    <main className="min-h-dvh bg-[var(--bg-desk)] px-4 py-6 sm:px-10">
      <div className="mx-auto max-w-[920px] space-y-4">
        <label className="flex items-center gap-2 text-caption text-[var(--text-secondary)]">
          OneNote answers
          <select
            value={scenario}
            onChange={(event) => setScenario(event.target.value as Scenario)}
          >
            {SCENARIOS.map((entry) => (
              <option key={entry}>{entry}</option>
            ))}
          </select>
        </label>
        <article
          className="device-card"
          data-device-row="this"
          data-tone="ok"
          aria-labelledby="lab-device"
        >
          <header className="device-card-head">
            <span aria-hidden className="device-card-light" />
            <div className="min-w-0 flex-1">
              <h3 id="lab-device" className="device-card-name">
                Study laptop
              </h3>
              <p className="device-card-meta">
                <span className="font-medium text-[var(--text-primary)]">
                  Syncing.
                </span>{" "}
                Everything is up to date.
              </p>
            </div>
            <span className="device-card-here">This computer</span>
          </header>
          <section aria-label="Files and folders on Study laptop">
            <ul className="device-folders">
              <li>
                <button type="button" className="device-folder-add">
                  <Icon name="add" size={16} />
                  Add a folder
                </button>
              </li>
              <li>
                <button type="button" className="device-folder-add">
                  <Icon name="document" size={16} />
                  Add files
                </button>
              </li>
              {picking ? (
                <OnenoteNotebooks
                  key={scenario}
                  bridge={bridge}
                  onClose={() => setPicking(false)}
                />
              ) : (
                <li>
                  <button
                    type="button"
                    className="device-folder-add"
                    onClick={() => setPicking(true)}
                  >
                    <Icon name="notebook" size={16} />
                    Add a OneNote notebook
                  </button>
                </li>
              )}
            </ul>
          </section>
        </article>
      </div>
    </main>
  );
}
