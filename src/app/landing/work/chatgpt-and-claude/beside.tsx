"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { IconButton } from "@/components/ui/icon-button";
import { byRailGroup, RAIL_DESTINATIONS } from "@/features/spectra/app-map";
import { presentWork } from "@/features/spectra/artifacts/presentation";
import { RAIL_ADD, RAIL_TAB_BODY, RAIL_TAB_CLOSE, railTabClass } from "@/features/spectra/components/rail-tabs";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { ClassShelf, classWorkspaceIdentity } from "@/features/spectra/organization/class-shelf";
import { LibraryShelf } from "@/features/spectra/organization/library-shelf";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { cn } from "@/lib/utils";
import { useWorld } from "../../kit/world-context";
import { classOfFolder } from "../../world/classes";
import { STORY } from "../../world/story";
import { CLASSES } from "../../world/works";
import type { HowWorld } from "../how-it-works/how-world";

/*
 * Spectra beside a chat, as it opens there (assistants/view, components/layout):
 * its rail, closed; the Library and what is open from it, as tabs; and under
 * them the page in front, on the chat's own white.
 */

const PLACES = byRailGroup(RAIL_DESTINATIONS.filter((place) => place.group === "main" || place.group === "tools"));
const FOOT = ["search", "bell", "settings", "mail"] as const;
const noop = () => undefined;

export type Front = "library" | "work";

export function SpectraHere({ work, front, onFront, onOpen, onShut, children }: { work: SpectraArtifact | null; front: Front; onFront: (front: Front) => void; onOpen: (work: SpectraArtifact) => void; onShut: () => void; children: ReactNode }) {
  const kind = work && presentWork(work.blueprintKey, work.title);
  const Kind = kind?.icon;
  return (
    <div className="ca-spectra">
      <aside className="spectra-shell-sidebar ca-spectra-rail" aria-hidden inert>
        <span className="ca-spectra-prism"><PrismLoader size={22} optics="dormant" interactive /></span>
        <nav className="spectra-shell-nav">
          {PLACES.map((place) => (
            <span key={place.key} className={place.key === "library" ? "spectra-rail-current" : undefined}>
              <Icon name={place.glyph} size={18} />
            </span>
          ))}
        </nav>
        <span className="ca-spectra-foot">
          <i>Y</i>
          {FOOT.map((name) => <span key={name} className="feedback-trigger"><Icon name={name} size={16} /></span>)}
        </span>
      </aside>
      <div className="ca-spectra-page">
        <header className="spectra-shell-tab-header pane-main-header">
          <div className="pane-row pane-row--main">
            <IconButton icon="sidebar" size="compact" label="The Library" className="pane-library-side" onClick={() => onFront("library")} />
            <div className="pane-row-tabs">
              <div className="pane-slot spectra-studio-tab-scroller inline-flex w-max max-w-full items-center gap-1.5 overflow-x-auto pr-1">
                <div className={cn(railTabClass(front === "library"), "ca-spectra-tab")}>
                  <button type="button" className={RAIL_TAB_BODY} aria-current={front === "library" ? "page" : undefined} onClick={() => onFront("library")}>
                    <Icon name="library" size={14} className="shrink-0 text-[var(--text-secondary)]" />
                    <span className="min-w-0 flex-1 truncate text-left">Library</span>
                  </button>
                </div>
                {work && Kind ? (
                  <div className={cn(railTabClass(front === "work"), "ca-spectra-tab")}>
                    <button type="button" className={RAIL_TAB_BODY} aria-current={front === "work" ? "page" : undefined} onClick={() => onFront("work")}>
                      <Kind size={14} style={{ color: kind.color }} />
                      <span className="min-w-0 flex-1 truncate text-left">{work.title}</span>
                    </button>
                    <button type="button" aria-label={`Close ${work.title}`} className={RAIL_TAB_CLOSE} onClick={onShut}>
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ) : null}
                <span className={RAIL_ADD} aria-hidden><Icon name="add" size={14} /></span>
              </div>
            </div>
          </div>
        </header>
        <div className="ca-spectra-front">
          <div className="ca-page" data-open={front === "work" || undefined} inert={front !== "work"}>{children}</div>
          {front === "library" ? <LibraryHere onOpen={onOpen} /> : null}
        </div>
      </div>
    </div>
  );
}

function LibraryHere({ onOpen }: { onOpen: (work: SpectraArtifact) => void }) {
  const world = useWorld() as HowWorld;
  const book = useClassBook();
  const [place, setPlace] = useState<TreeNode | null>(null);
  const key = place ? classOfFolder(place.nodeId) : null;
  const go = (node: TreeNode) => {
    if (node.kind === "workspace") return setPlace(node);
    const work = world.workOf(node);
    if (work) onOpen(work);
  };
  return (
    <div className="hw-library ca-spectra-library" onClickCapture={(event) => (event.target as HTMLElement).closest("a[href]") && event.preventDefault()}>
      <header>
        {place ? (
          <button type="button" className="hw-back" onClick={() => setPlace(null)}>
            <Icon name="chevronLeft" size={15} />
            Library
          </button>
        ) : null}
        <h3>{place?.name ?? "Library"}</h3>
      </header>
      <div className="hw-library-page">
        {place && key ? (
          <ClassShelf folderId={place.nodeId} workspaceId={CLASSES[key].workspaceId} name={place.name} identity={classWorkspaceIdentity(place, book)} providerClassId={CLASSES[key].providerClassId} now={STORY.evening} onOpen={go} onMenu={noop} />
        ) : (
          <LibraryShelf nodes={world.places} now={STORY.evening} onOpen={go} onMenu={noop} />
        )}
      </div>
    </div>
  );
}
