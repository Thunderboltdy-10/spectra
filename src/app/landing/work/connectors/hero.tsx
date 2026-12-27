"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { ConnectionsMap } from "@/features/spectra/connections/connections-map";
import { accountNode, computerNode, plural, schoolNode, type AccountOverview, type LineState, type MapNode } from "@/features/spectra/connections/model";
import { shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { tone } from "../how-it-works/thought";
import { travelTo } from "./travel";

/*
 * The app's own map of what is connected (Connections). Each in turn brings
 * something in; pressing one goes to its part of the page.
 */

const ON = ["files", "calendar", "mail", "tasks"];
const account = (id: string, provider: string, name: string, colour: string, folders: number, files: number, abilities: string[]) =>
  ({ _id: id, provider, nickname: name, label: name, colour, state: "active", folders, files, needsYou: 0, linked: folders + files, syncing: 0, paused: 0, abilities: Object.fromEntries(ON.map((each) => [each, abilities.includes(each) ? "on" : "off"])) }) as unknown as AccountOverview;

type Held = { node: MapNode; to: string; folders?: number; files?: number };
const HELD: Held[] = [
  { to: "computer", folders: 2, files: 18, node: { ...computerNode({ key: "computer:cn", kind: "computer", name: "Your computer", state: "synced", folders: 2, files: 18 }) } },
  { to: "google", folders: 3, files: 12, node: accountNode(account("cn-google", "google", "Google", "blue", 3, 12, ON)) },
  { to: "microsoft", folders: 2, files: 9, node: accountNode(account("cn-microsoft", "microsoft", "Microsoft", "violet", 2, 9, ON)) },
  { to: "notion", files: 6, node: accountNode(account("cn-notion", "notion", "Notion", "orange", 0, 6, ["files"])) },
  { to: "managebac", node: { ...schoolNode({ status: "connected", running: false, failed: false, classes: 5, toReview: 0 }), id: "cn-school" } },
];
const TURNS = [1, 4, 2, 0, 3];
const noop = () => undefined;

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const down = useRef<[number, number]>([0, 0]);
  /** Which one is bringing something in, and how many more files each has by now. */
  const [busy, setBusy] = useState<number | null>(null);
  const [more, setMore] = useState<Record<number, number>>({});
  const nodes = useMemo(
    () =>
      HELD.map(({ node, to, folders, files }, index) => ({
        ...node,
        href: `#${to}`,
        line: (busy === index ? "syncing" : "synced") as LineState,
        sentence: `See what ${node.id === "cn-school" ? "ManageBac" : node.name} brings`,
        detail: files ? [folders ? plural(folders, "folder") : "", plural(files + (more[index] ?? 0), "file")].filter(Boolean).join(", ") : node.detail,
      })),
    [busy, more],
  );

  useEffect(() => {
    if (mapRef.current) shine("cn-top", { el: mapRef.current, at: [0.5, 0.5], rx: 720, ry: 340, strength: 0.46, hues: [3.4, 5.6], flow: 0.5, ease: 1200 });
  }, []);
  useLoop(ref, {
    threshold: 0.3,
    round: async ({ wait, signal, round }) => {
      if (!round) await wait(1300);
      for (const index of TURNS) {
        if (signal.aborted) return;
        setBusy(index);
        await wait(2200);
        if (HELD[index]!.files) setMore((was) => ({ ...was, [index]: ((was[index] ?? 0) + 1) % 6 }));
        setBusy(null);
        await wait(350);
      }
    },
  });

  const press = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href^='#']");
    const node = (event.target as HTMLElement).closest<HTMLElement>("[data-cx-node]");
    const chip = (event.target as HTMLElement).closest(".cx-node-chips");
    if (!node || (!link && !chip)) return;
    event.preventDefault();
    event.stopPropagation();
    // The end of a drag is not a press: a node can be put anywhere on the map, as in the app.
    if (event.detail && Math.hypot(event.clientX - down.current[0], event.clientY - down.current[1]) > 5) return;
    const to = HELD.find((each) => each.node.id === node.dataset.cxNode)?.to;
    if (to) travelTo(to, node.querySelector(".cx-tile"));
  };

  return (
    <section ref={ref} className="ca-hero cn-hero" {...tone("#4f9fe6", "#9176e8")}>
      <h1>
        {"Everything you already use, in Spectra.".split(" ").map((word, index) => (
          <span key={index} style={{ "--i": index, "--hue": index < 4 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>{word}{" "}</span>
        ))}
      </h1>
      <p>Connect it once and it is all here. Press one to see what it brings.</p>
      <div ref={mapRef} className="cn-map" onPointerDownCapture={(event: PointerEvent) => void (down.current = [event.clientX, event.clientY])} onClickCapture={press}>
        <ConnectionsMap nodes={nodes} onSwitchOn={noop} />
      </div>
    </section>
  );
}
