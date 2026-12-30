"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { cn } from "@/lib/utils";
import type { Place, PlaceView } from "./place";
import type { CodeEntry } from "./protocol";

type Row = { path: string; depth: number; entry: CodeEntry } | { path: string; depth: number; note: string };

export function rowsOf(view: Pick<PlaceView, "folders" | "spread">, at = "", depth = 0): Row[] {
  const folder = view.folders[at];
  if (!folder) return [];
  if (folder.trouble !== undefined) return [{ path: `${at}/`, depth, note: folder.trouble }];
  return folder.entries.flatMap((entry): Row[] => {
    const path = at ? `${at}/${entry.name}` : entry.name;
    const row = { path, depth, entry };
    return entry.folder && !entry.away && view.spread.has(path) ? [row, ...rowsOf(view, path, depth + 1)] : [row];
  });
}

const split = (path: string) => [path.slice(path.lastIndexOf("/") + 1), path.slice(0, Math.max(0, path.lastIndexOf("/")))] as const;

/** Files by name: the likeliest first, and Enter opens it. */
function Found({ paths, query, onOpen }: { paths: readonly string[] | null; query: string; onOpen: (path: string) => void }) {
  if (!paths) return null;
  if (!paths.length) return <p className="code-tree-note">No file is called “{query}”.</p>;
  return paths.map((path) => {
    const [name, folder] = split(path);
    return (
      <button key={path} type="button" className="code-tree-row" data-found="" title={path} onClick={() => onOpen(path)}>
        <span className="shrink-0">{name}</span>
        <span className="min-w-0 truncate text-[var(--text-tertiary)]">{folder}</span>
      </button>
    );
  });
}

/** The project's files. A folder is read when it opens, and again when something in it comes or goes. */
export function FileTree({ place, view, search, current: opened }: { place: Place; view: PlaceView; search: RefObject<HTMLInputElement | null>; /** The file open beside it. */ current?: string }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<readonly string[] | null>(null);
  const [at, setAt] = useState("");
  const tree = useRef<HTMLDivElement>(null);
  const looked = query.trim();
  useEffect(() => {
    if (!looked) return setFound(null);
    let live = true;
    const timer = setTimeout(() => place.find(looked).then((paths) => live && setFound(paths), () => live && setFound([])), 100);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [looked, place, view.all]);

  const rows = rowsOf(view);
  const leftOut = Object.values(view.folders).reduce((sum, folder) => sum + (folder.trouble === undefined ? folder.leftOut : 0), 0);
  const current = rows.some((row) => row.path === at) ? at : rows[0]?.path;
  const open = (path: string) => place.open(path);
  const step = (from: Element | null, by: 1 | -1) => (by === 1 ? from?.nextElementSibling : from?.previousElementSibling) as HTMLElement | null | undefined;

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = rows.find((one) => one.path === (document.activeElement as HTMLElement | null)?.dataset.path);
    if (!row || !("entry" in row)) return;
    const spread = view.spread.has(row.path);
    if (event.key === "ArrowDown") step(document.activeElement, 1)?.focus();
    else if (event.key === "ArrowUp") step(document.activeElement, -1)?.focus();
    else if (event.key === "ArrowRight" && row.entry.folder && !row.entry.away) {
      if (spread) step(document.activeElement, 1)?.focus();
      else place.spreadOut(row.path, true);
    } else if (event.key === "ArrowLeft") {
      if (row.entry.folder && spread) place.spreadOut(row.path, false);
      else [...(tree.current?.querySelectorAll<HTMLElement>("[data-path]") ?? [])].find((one) => one.dataset.path === split(row.path)[1])?.focus();
    } else return;
    event.preventDefault();
  };

  return (
    <div className="code-files">
      <SearchField
        ref={search}
        value={query}
        onChange={setQuery}
        label="Find a file by name"
        className="code-files-search"
        onKeyDown={(event) => {
          if (event.key === "Enter" && found?.[0]) open(found[0]);
          else if (event.key === "Escape" && query) setQuery("");
          else if (event.key === "ArrowDown") tree.current?.querySelector<HTMLElement>("button")?.focus();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {looked ? (
        <div ref={tree} className="code-tree"><Found paths={found} query={looked} onOpen={open} /></div>
      ) : (
        <div className="code-tree">
          <div ref={tree} role="tree" aria-label="Files" onKeyDown={keys}>
            {rows.map((row) =>
              "note" in row ? (
                <p key={row.path} className="code-tree-note" style={{ paddingLeft: 12 + row.depth * 14 }}>{row.note}</p>
              ) : (
                <button
                  key={row.path}
                  type="button"
                  role="treeitem"
                  data-path={row.path}
                  aria-level={row.depth + 1}
                  aria-expanded={row.entry.folder && !row.entry.away ? view.spread.has(row.path) : undefined}
                  aria-selected={row.path === opened}
                  data-on={row.path === opened || undefined}
                  tabIndex={row.path === current ? 0 : -1}
                  className="code-tree-row"
                  data-quiet={row.entry.ignored || row.entry.away || undefined}
                  style={{ paddingLeft: 8 + row.depth * 14 }}
                  title={row.entry.away ? "A link that leads out of the project" : undefined}
                  disabled={row.entry.away}
                  onFocus={() => setAt(row.path)}
                  onClick={() => (row.entry.folder ? place.spreadOut(row.path, !view.spread.has(row.path)) : open(row.path))}
                >
                  {row.entry.folder ? <Icon name="chevronRight" size={14} className={cn("code-step-chevron", view.spread.has(row.path) && "rotate-90")} /> : <span className="w-3.5 shrink-0" />}
                  <span className="truncate">{row.entry.name}</span>
                </button>
              ),
            )}
          </div>
          {view.folders[""] && !rows.length ? <p className="code-tree-note">This folder is empty.</p> : null}
          {leftOut || view.all ? (
            <Button variant="ghost" className="code-tree-all" onClick={() => place.showAll(!view.all)}>{view.all ? "Hide what git leaves out" : `Show ${leftOut} left out by git`}</Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
