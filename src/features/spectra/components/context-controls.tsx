"use client";

import { buttonVariants } from "@/components/ui/button";
import { AnimatePresence, motion } from "framer-motion";
import { BookOpen, Files, Search } from "@/components/icons/glyph-icons";
import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { presentById } from "../artifacts/presentation";
import { searchSpectra, type SpectraWorkspace } from "../data/api";
import { isArtifactTypeKey } from "../artifacts/registry";
import { SEMANTIC_DEBOUNCE_MS, useSemanticSearch } from "../semantic/use-semantic";
import { expectLanding } from "../anchors/open-anchor";
import { regionOfResult } from "../anchors/locate";
import { toast } from "@/components/ui/toast";

export function showContinuationConflict({
  currentTitle,
  candidateTitle,
  onReplace,
  onCancel,
}: {
  currentTitle: string;
  candidateTitle: string;
  onReplace: () => void;
  onCancel: () => void;
}) {
  toast.custom(
    (id) => (
      <div
        role="alertdialog"
        aria-label="Choose conversation continuation"
        className="w-[min(430px,calc(100vw-28px))] rounded-surface border border-[var(--border-default)] bg-[var(--bg-elevated)] p-4 shadow-hover"
      >
        <div className="text-caption font-semibold text-[var(--text-primary)]">
          Keep the continuation coherent
        </div>
        <p className="mt-1 text-micro leading-5 text-[var(--text-secondary)]">
          You are continuing {currentTitle} while opening {candidateTitle}.
          Choose what the next message should continue.
        </p>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => toast.dismiss(id)}
            className="min-h-9 rounded-control px-2.5 text-micro text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            Keep current
          </button>
          <button
            type="button"
            onClick={() => {
              toast.dismiss(id);
              onCancel();
            }}
            className="min-h-9 rounded-control px-2.5 text-micro text-[var(--danger)] hover:bg-[color-mix(in_oklab,var(--danger)_7%,transparent)]"
          >
            Cancel opening
          </button>
          <button
            type="button"
            onClick={() => {
              toast.dismiss(id);
              onReplace();
            }}
            className={buttonVariants({ variant: "primary" })}
          >
            Replace continuation
          </button>
        </div>
      </div>
    ),
    { duration: 12_000 },
  );
}

/**
 * What can be done with the work picked in Select, all of it at once: ask
 * Spectra about it, or lay it out side by side. It rises over the island
 * with the first pick and goes with the last; Done ends picking.
 */
export function SelectionActionBar({
  count,
  onClear,
  onExit,
  onTile,
  onAsk,
  onShare,
}: {
  count: number;
  onClear: () => void;
  onExit: () => void;
  onTile?: () => void;
  onAsk?: () => void;
  /** Show the picked works to the people of the workspaces they are in, or make them private again. */
  onShare?: (shared: boolean) => void;
}) {
  return (
    <AnimatePresence>
      {count > 0 ? (
        <motion.div
          role="toolbar"
          aria-label="Picked artifact"
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.97 }}
          transition={{ type: "spring", stiffness: 520, damping: 34 }}
          className="pick-bar"
        >
          <span className="pick-bar-count">
            <span key={count} className="pick-bar-number">
              {count}
            </span>
            picked
          </span>
          {onAsk ? (
            <button type="button" onClick={onAsk} className="pick-bar-action pick-bar-primary">
              Ask Spectra
            </button>
          ) : null}
          {onTile ? (
            <button type="button" onClick={onTile} className="pick-bar-action">
              Side by side
            </button>
          ) : null}
          {onShare ? (
            <>
              <button type="button" onClick={() => onShare(true)} className="pick-bar-action" title="Show these to the people of the workspace they are in">
                Share
              </button>
              <button type="button" onClick={() => onShare(false)} className="pick-bar-action" title="Only you see these">
                Private
              </button>
            </>
          ) : null}
          <button type="button" onClick={onClear} className="pick-bar-action">
            Clear
          </button>
          <span aria-hidden className="pick-bar-rule" />
          <button type="button" onClick={onExit} className="pick-bar-action">
            Done
          </button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * Work comes from the semantic layer (meaning and words, what is open ranks
 * first). Workspaces have no semantic kind, so they are found by name through
 * the authorized index, as in the command bar.
 */
export function GlobalSearch({
  onOpenArtifact,
  onOpenWorkspace,
  openItemIds,
  trigger = "button",
}: {
  onOpenArtifact: (artifactId: string) => void;
  onOpenWorkspace: (workspace: SpectraWorkspace) => void;
  /** Items open on screen, most important first. A ranking hint, never a filter. */
  openItemIds?: string[];
  trigger?: "button" | "icon";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [searchingWorkspaces, setSearchingWorkspaces] = useState(false);
  const [workspaceError, setWorkspaceError] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const searchSequence = useRef(0);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const [workspaces, setWorkspaces] = useState<SpectraWorkspace[]>([]);
  const ready = query.trim().length >= 2;
  const work = useSemanticSearch(query, { kinds: ["artifact"], limit: 20, enabled: open, openItemIds });
  const artifacts = ready ? work.results : [];
  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setWorkspaces([]);
      setSearchingWorkspaces(false);
      setWorkspaceError(false);
      return;
    }
    const sequence = ++searchSequence.current;
    const controller = new AbortController();
    setSearchingWorkspaces(true);
    setWorkspaceError(false);
    const timer = window.setTimeout(
      () =>
        void searchSpectra(query.trim(), { signal: controller.signal })
          .then((value) => {
            if (searchSequence.current === sequence) setWorkspaces(value.workspaces);
          })
          .catch(() => {
            if (searchSequence.current === sequence && !controller.signal.aborted) {
              setWorkspaces([]);
              setWorkspaceError(true);
            }
          })
          .finally(() => {
            if (searchSequence.current === sequence) setSearchingWorkspaces(false);
          }),
      SEMANTIC_DEBOUNCE_MS,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, searchRetry]);
  const pending = work.status === "loading" || searchingWorkspaces;
  const searching = ready && pending && !artifacts.length && !workspaces.length;
  const failed = ready && !pending && (work.status === "error" || workspaceError) && !artifacts.length && !workspaces.length;
  // One half failed while the other found something: say which half is missing.
  const partlyFailed = ready && !pending && !failed
    ? work.status === "error" ? "Artifacts could not be searched." : workspaceError ? "Workspaces could not be searched." : null
    : null;
  // Results of the last search stay in view while the next loads, but cannot be opened: they may not match any more.
  const stale = ready && pending;
  const retry = () => {
    work.refresh();
    setSearchRetry((current) => current + 1);
  };
  return (
    <>
      <button
        type="button"
        onClick={() => {
          // Each opening is a new search; the last query and its results stay
          // behind rather than greeting the next visit.
          setQuery("");
          setOpen(true);
        }}
        className={
          trigger === "icon"
            ? "flex h-9 w-9 items-center justify-center rounded-control text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            : "flex h-9 items-center gap-2 rounded-control border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-caption font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        }
        title="Search Spectra"
        aria-label="Search artifacts and workspaces"
        aria-expanded={open}
        aria-controls="spectra-global-search-dialog"
      >
        <Search className="h-4 w-4" />
        {trigger === "button" ? <span>Search</span> : null}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          id="spectra-global-search-dialog"
          layer="composer-dock"
          aria-describedby={undefined}
          hideCloseButton
          onOpenAutoFocus={(event) => {
            // Focus the field here, not with autoFocus: the dialog records the
            // search button as the place to return to before this runs.
            event.preventDefault();
            fieldRef.current?.focus();
          }}
          className="top-[12vh] w-[calc(100%-2rem)] max-w-[680px] translate-y-0 gap-0 overflow-hidden p-0"
        >
          <DialogTitle className="sr-only">Search Spectra</DialogTitle>
          <div className="flex items-center gap-3 border-b border-[var(--border-default)] px-4">
            <Search className="h-5 w-5 text-[var(--accent-cyan)]" />
            <input
              ref={fieldRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search your artifacts by meaning or words, and workspaces by name…"
              className="h-14 min-w-0 flex-1 bg-transparent text-subhead text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
            <IconButton icon="close" label="Close search" size="compact" onClick={() => setOpen(false)} />
          </div>
          <div className="max-h-[58vh] overflow-y-auto p-2">
            {searching ? (
              <div className="space-y-2 px-2 py-3" aria-label="Searching">
                <div data-life-ghost className="h-10 animate-pulse rounded-control bg-[var(--bg-secondary)]" />
                <div data-life-ghost className="h-10 animate-pulse rounded-control bg-[var(--bg-secondary)] [animation-delay:90ms]" />
                <div data-life-ghost className="h-10 animate-pulse rounded-control bg-[var(--bg-secondary)] [animation-delay:180ms]" />
              </div>
            ) : null}
            {ready && work.degraded && work.degraded !== "index_partial" ? (
              <p role="status" className="px-2 py-1 text-caption text-[var(--text-tertiary)]">Matching exact words only right now.</p>
            ) : null}
            {!ready ? (
              <div className="px-3 py-10 text-center">
                <Search className="mx-auto h-5 w-5 text-[var(--text-tertiary)]" />
                <p className="mt-3 text-caption text-[var(--text-secondary)]">
                  Search across your Spectra workspace.
                </p>
              </div>
            ) : null}
            {partlyFailed ? (
              <p className="flex items-center gap-2 px-2.5 py-1.5 text-micro text-[var(--danger)]" role="status">
                {partlyFailed}
                <button type="button" className="rounded-control px-1.5 py-0.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]" onClick={retry}>
                  Retry
                </button>
              </p>
            ) : null}
            {workspaces.length ? (
              <section aria-busy={stale || undefined} className={stale ? "pointer-events-none opacity-60" : undefined} inert={stale || undefined}>
                <div className="px-2 py-1.5 text-micro font-semibold text-[var(--text-tertiary)]">
                  Workspaces
                </div>
                {workspaces.map((workspace) => (
                  <button
                    key={workspace._id}
                    type="button"
                    onClick={() => {
                      onOpenWorkspace(workspace);
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-control px-2.5 py-2 text-left hover:bg-[var(--bg-hover)]"
                  >
                    <BookOpen className="h-4 w-4 text-[var(--accent-cyan)]" />
                    <span>
                      <span className="block text-caption font-medium text-[var(--text-primary)]">
                        {workspace.title}
                      </span>
                      <span className="line-clamp-1 text-micro text-[var(--text-tertiary)]">
                        {workspace.description}
                      </span>
                    </span>
                  </button>
                ))}
              </section>
            ) : null}
            {artifacts.length ? (
              <section aria-busy={stale || undefined} className={stale ? "mt-2 pointer-events-none opacity-60" : "mt-2"} inert={stale || undefined}>
                <div className="px-2 py-1.5 text-micro font-semibold text-[var(--text-tertiary)]">
                  Artifact
                </div>
                {artifacts.map((result) => {
                  const meta = result.subtype && isArtifactTypeKey(result.subtype) ? presentById(result.itemId, result.subtype) : null;
                  const Icon = meta?.icon ?? Files;
                  return (
                    <button
                      key={result.itemId}
                      type="button"
                      onClick={() => {
                        expectLanding(result.itemId, regionOfResult(result));
                        onOpenArtifact(result.itemId);
                        setOpen(false);
                      }}
                      className="flex w-full min-w-0 items-center gap-3 rounded-control px-2.5 py-2 text-left hover:bg-[var(--bg-hover)]"
                    >
                      <Icon className="h-4 w-4 shrink-0" style={meta ? { color: meta.color } : undefined} />
                      <span className="min-w-0">
                        <span className="block truncate text-caption font-medium text-[var(--text-primary)]">
                          {result.title || "Untitled"}
                        </span>
                        <span className="block truncate text-micro text-[var(--text-tertiary)]">
                          {[result.typeLabel, result.location ?? result.snippet].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </section>
            ) : null}
            {failed ? (
              <div className="px-3 py-8 text-center" role="alert">
                <p className="text-caption text-[var(--danger)]">{work.error ?? "Search failed."}</p>
                <button
                  type="button"
                  className="mt-2 rounded-control px-3 py-1.5 text-caption font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  onClick={retry}
                >
                  Retry search
                </button>
              </div>
            ) : null}
            {ready && !pending && !failed && !workspaces.length && !artifacts.length ? (
              <p className="px-3 py-12 text-center text-caption text-[var(--text-secondary)]">
                No matching workspaces or artifact.
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
