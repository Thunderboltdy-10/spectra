"use client";

import { useConvex } from "convex/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { Folder } from "@/components/icons/glyph-icons";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { api } from "../../../../convex/_generated/api";
import type { SpectraArtifact } from "../data/api";
import { spectraShellHref } from "../pages/shell-location";
import { useListedWorks } from "../threads/work-list";
import { continueWork, useOpenWork } from "../work-units/open-work";
import { artifactPlacements } from "./spectra-view-model";

/*
 * Where a work is kept, as a place you can go to. Asked once per placement and
 * remembered for the sitting: a moved work corrects itself when it is reopened,
 * and an open page never holds a live subscription just for this line.
 */

/** One folder on the way to a work: its name and where it opens. */
export type WorkPlaceStep = { title: string; href: string };
export type WorkPlace = { key: string; segments: string[]; href: string; steps: WorkPlaceStep[] };

const stepsOf = (ancestors: readonly { id: string; title: string }[]): WorkPlaceStep[] =>
  ancestors.map((node) => ({ title: node.title, href: spectraShellHref({ surface: "library", nodeId: node.id }) }));

const known = new Map<string, Promise<{ id: string; title: string }[] | null>>();
const AFTER_MS = 5 * 60_000;
let moves = 0;
const watching = new Set<() => void>();
const watchMoves = (listener: () => void) => {
  watching.add(listener);
  return () => void watching.delete(listener);
};

/** Something was moved from here: every place on screen is asked for again. */
export function forgetWorkPlaces() {
  known.clear();
  moves += 1;
  for (const listener of watching) listener();
}

function remember(nodeId: string, ask: () => Promise<{ id: string; title: string }[] | null>) {
  const held = known.get(nodeId);
  if (held) return held;
  const asked = ask().catch(() => {
    known.delete(nodeId);
    return null;
  });
  known.set(nodeId, asked);
  window.setTimeout(() => known.delete(nodeId), AFTER_MS);
  return asked;
}

export function useWorkPlaces(work: SpectraArtifact): WorkPlace[] {
  const convex = useConvex();
  const placements = artifactPlacements(work);
  const moved = useSyncExternalStore(watchMoves, () => moves, () => 0);
  const key = placements.map((placement) => placement.nodeId).join("|");
  const [paths, setPaths] = useState<Record<string, { id: string; title: string }[]>>({});

  useEffect(() => {
    let current = true;
    for (const placement of placements) {
      if (!placement.nodeId) continue;
      void remember(placement.nodeId, async () => {
        const path = await convex.query(api.orgTree.path, { nodeId: placement.nodeId });
        return path ? [...path.ancestors, path.node].filter((node) => node.kind !== "work").map((node) => ({ id: String(node.nodeId), title: node.name })) : null;
      }).then((ancestors) => {
        if (current && ancestors) setPaths((was) => ({ ...was, [placement.nodeId]: ancestors }));
      });
    }
    return () => {
      current = false;
    };
    // `key` stands for the placements.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convex, key, moved]);

  // Not filed in a workspace: where it sits in the Library tree, its own folders.
  const filedId = placements.length || work.ownership === "shared" ? null : String(work._id);
  const [filed, setFiled] = useState<{ workId: string; ancestors: { id: string; title: string }[] } | null>(null);
  useEffect(() => {
    if (!filedId) return;
    let current = true;
    void remember(`work:${filedId}`, async () => {
      const found = await convex.query(api.orgTree.liveIdentities, { sources: [{ kind: "work", sourceId: filedId }] });
      const nodeId = found.identities[0]?.nodeId;
      if (!nodeId) return null;
      const path = await convex.query(api.orgTree.path, { nodeId: String(nodeId) });
      return path ? path.ancestors.filter((node) => node.kind !== "work").map((node) => ({ id: String(node.nodeId), title: node.name })) : null;
    }).then((ancestors) => {
      if (current && ancestors) setFiled({ workId: filedId, ancestors });
    });
    return () => {
      current = false;
    };
  }, [convex, filedId, moved]);
  if (filedId && filed?.workId === filedId && filed.ancestors.length) {
    const last = filed.ancestors.at(-1)!;
    return [{ key: `work:${filedId}`, segments: filed.ancestors.map((node) => node.title), href: spectraShellHref({ surface: "library", nodeId: last.id }), steps: stepsOf(filed.ancestors) }];
  }

  return placements.map((placement) => {
    const ancestors = paths[placement.nodeId] ?? [];
    const last = ancestors.at(-1);
    const href = last ? spectraShellHref({ surface: "library", nodeId: last.id }) : spectraShellHref({ surface: "library", workspaceId: placement.workspaceId });
    return {
      key: placement.nodeId,
      segments: ancestors.length ? ancestors.map((node) => node.title) : [placement.workspaceTitle],
      href,
      steps: ancestors.length ? stepsOf(ancestors) : [{ title: placement.workspaceTitle, href }],
    };
  });
}

/**
 * Goes to one place a work is kept. Each folder on the path is its own link,
 * so the one under the pointer is underlined and opens itself, not only the
 * last.
 */
export function WorkPlaceLink({ place, className, bare = false }: { place: WorkPlace; className?: string; /** Without the folder: the line it is on has one. */ bare?: boolean }) {
  const router = useRouter();
  const steps = place.steps.length ? place.steps : [{ title: place.segments.join(" / "), href: place.href }];
  return (
    <nav className={className ?? "work-origin"} aria-label="Where this is kept">
      {bare ? null : <Folder className="size-3.5 shrink-0" />}
      <span className="work-origin-path">
        {steps.map((step, index) => (
          <span key={`${index}:${step.href}`}>
            {index ? <span aria-hidden className="work-origin-slash">/</span> : null}
            <button type="button" className="work-origin-step" title={`Open ${step.title}`} aria-current={index === steps.length - 1 ? "location" : undefined} onClick={() => router.push(step.href)}>
              {step.title}
            </button>
          </span>
        ))}
      </span>
    </nav>
  );
}

/**
 * The line under an artifact's title: the work in progress it belongs to, or
 * where it is kept (About always says that). In several works it is the one it
 * was opened from, or the one worked on last.
 */
export function WorkOrigin({ work }: { work: SpectraArtifact }) {
  const id = String(work._id);
  const going = useListedWorks()?.filter((unit) => !unit.done && unit.artifactIds.includes(id)) ?? [];
  const from = useOpenWork((state) => state.from[id]);
  const front = useOpenWork((state) => state.front?.id);
  const unit = going.find((each) => each.id === front) ?? going.find((each) => each.id === from) ?? going[0];
  if (!unit) return <KeptIn work={work} />;
  const others = going.filter((each) => each !== unit);
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <button type="button" className="work-origin" title={`Open ${unit.title}`} onClick={() => continueWork(unit.id, { beside: id })}>
        <Icon name="work" size={14} className="shrink-0" />
        <span className="work-origin-path">{unit.title}</span>
      </button>
      {others.length ? <span className="shrink-0 text-micro text-[var(--text-tertiary)]" title={others.map((each) => each.title).join(", ")}>and {others.length} more</span> : null}
    </div>
  );
}

function KeptIn({ work }: { work: SpectraArtifact }) {
  const router = useRouter();
  const places = useWorkPlaces(work);
  const first = places[0];
  if (first)
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <WorkPlaceLink place={first} />
        {places.length > 1 ? <span className="shrink-0 text-micro text-[var(--text-tertiary)]">and {places.length - 1} more</span> : null}
      </div>
    );
  if (work.ownership === "shared")
    return (
      <p className="work-origin" data-still>
        <Folder className="size-3.5 shrink-0" />
        Shared with you{work.owner?.name ? ` by ${work.owner.name}` : ""}
      </p>
    );
  return (
    <button type="button" className="work-origin" onClick={() => router.push(spectraShellHref({ surface: "library" }))}>
      <Folder className="size-3.5 shrink-0" />
      Your library
    </button>
  );
}
