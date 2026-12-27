"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ConnectionsMap } from "@/features/spectra/connections/connections-map";
import { accountNode, computerNode, schoolNode, type AccountOverview, type LineState, type MapNode } from "@/features/spectra/connections/model";
import { flash, shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";

/*
 * The app's own map of what is connected, filling up: their computer, each
 * account, and the school. The ones not on it yet can be added by hand too.
 */

const account = (id: string, provider: string, nickname: string, colour: string, folders: number, files: number, abilities: string[]) =>
  ({ _id: id, provider, nickname, label: nickname, colour, state: "active", folders, files, needsYou: 0, linked: folders + files, syncing: 0, paused: 0, abilities: Object.fromEntries(["files", "calendar", "mail", "tasks"].map((each) => [each, abilities.includes(each) ? "on" : "off"])) }) as unknown as AccountOverview;
const ON = ["files", "calendar", "mail", "tasks"];
const NODES: MapNode[] = [
  accountNode(account("cn-google", "google", "Google", "blue", 3, 12, ON)),
  computerNode({ key: "computer:this", kind: "computer", name: "Your computer", state: "synced", folders: 2, files: 18 }),
  accountNode(account("cn-microsoft", "microsoft", "Microsoft", "violet", 2, 9, ON)),
  accountNode(account("cn-notion", "notion", "Notion", "orange", 0, 6, ["files"])),
  schoolNode({ status: "connected", running: false, failed: false, classes: 5, toReview: 0 }),
];
const ALL = NODES.length;

export function Everything() {
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const theirs = useTheirs();
  const [count, setCount] = useState(2);
  /** The last to come is still bringing things in. */
  const [fresh, setFresh] = useState(false);
  const nodes = useMemo(() => NODES.slice(0, count).map((node, index) => ({ ...node, line: (fresh && index === count - 1 ? "syncing" : "synced") as LineState })), [count, fresh]);

  useEffect(() => {
    if (stageRef.current) shine("cn-all", { el: stageRef.current, at: [0.5, 0.5], rx: 620, ry: 300, strength: 0.46, hues: [3.4, 5.6], flow: 0.5, ease: 1200 });
  }, []);

  const add = () => {
    setCount((was) => Math.min(ALL, was + 1));
    setFresh(true);
  };
  const light = () => {
    const el = [...(stageRef.current?.querySelectorAll<HTMLElement>("[data-cx-node]") ?? [])].find((node) => node.dataset.line === "syncing");
    if (el) flash({ el, rx: 200, ry: 110, strength: 0.6, hues: [3.4, 5], hold: 500 });
  };

  useLoop(sceneRef, {
    threshold: 0.4,
    open: ({ still }) => {
      if (still) setCount(ALL);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      setCount(2);
      setFresh(true);
      await wait(1000);
      for (let index = 2; index < ALL && !signal.aborted && !theirs.now(); index += 1) {
        add();
        await wait(60);
        light();
        await wait(1000);
      }
      setFresh(false);
      await wait(6000);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene cn-all" data-lay="middle" {...tone("#4f9fe6", "#9176e8")} aria-labelledby="cn-all">
      <div className="hw-copy">
        <Thought id="cn-all" text="Connect one, or all of them.">Personal and school accounts together, as many as you have.</Thought>
      </div>
      <div
        ref={stageRef}
        className="hw-stage cn-all-map"
        {...theirs.on}
        onClickCapture={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest("[data-cx-empty]")) {
            event.preventDefault();
            event.stopPropagation();
            add();
          } else if (target.closest("a[href]")) event.preventDefault();
        }}
      >
        <ConnectionsMap nodes={nodes} onSwitchOn={noop} />
      </div>
      <p className="cn-all-more">
        <Link href="/landing/work/desktop" className="wk-button" data-tone="plain">Connect your computer</Link>
        <Link href="/landing/work/chatgpt-and-claude" className="wk-button" data-tone="plain">Use it with ChatGPT or Claude</Link>
      </p>
    </section>
  );
}
const noop = () => undefined;
