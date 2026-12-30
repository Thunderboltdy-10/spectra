"use client";

import { Icon } from "@/components/icons/icon";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { VISUAL } from "../../../../shared/saved-visual";
import { sourceTint, type ConnectedSource } from "./connected-section";
import { SurfaceFilter } from "./surface-chrome";
import type { TreeNode } from "./tree-client";

/*
 * Where a Library item comes from (Library, "From"). A synced folder or file
 * is an ordinary Library item that carries its source; the list shows it in a
 * column and can be narrowed to one source, instead of each source being a
 * page of its own.
 */

/** "anywhere", "spectra" (made or uploaded here), or a connection key. */
export type FromFilter = string;
export const FROM_ANYWHERE: FromFilter = "anywhere";
export const FROM_SPECTRA: FromFilter = "spectra";

export function matchesFrom(node: TreeNode, filter: FromFilter) {
  if (filter === FROM_ANYWHERE) return true;
  const from = node.from;
  if (filter === FROM_SPECTRA) return !from;
  return from === filter;
}

/** What the From column says for a row with no connection. */
function ownOrigin(node: TreeNode) {
  if (node.kind === "work") return node.source?.nativeFormat && node.source.nativeFormat !== VISUAL ? "Uploaded" : "Made in Spectra";
  if (node.kind === "thread") return "Chat";
  return null;
}

/** The From cell: the source's glyph and name, or where Spectra's own things came from. */
export function FromCell({ node, sources }: { node: TreeNode; sources: ReadonlyMap<string, ConnectedSource> }) {
  const source = node.from ? sources.get(node.from) : undefined;
  if (source) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-caption text-[var(--text-secondary)]">
        <span aria-hidden className="connected-tile connected-tile--small" style={{ "--tile-tint": sourceTint(source) } as React.CSSProperties}>
          <Icon name={source.glyph} size={11} />
        </span>
        <span className="truncate">{source.name}</span>
      </span>
    );
  }
  const own = node.from ? "Disconnected" : ownOrigin(node);
  return <span className="block truncate text-caption text-[var(--text-tertiary)]">{own}</span>;
}

type FromChoice = { value: FromFilter; onChange: (next: FromFilter) => void; sources: readonly ConnectedSource[] };

/** Where things are from, in the bar while the Library is narrowed to one source. */
export function SurfaceFromFilter({ value, onChange, sources }: FromChoice) {
  if (value === FROM_ANYWHERE) return null;
  const picked = sources.find((source) => source.key === value);
  return (
    <SurfaceFilter
      label={`From ${value === FROM_SPECTRA ? "Spectra" : (picked?.name ?? "somewhere disconnected")}`}
      glyph={<Icon name={picked?.glyph ?? "upload"} size={14} />}
      choices={<FromChoices value={value} onChange={onChange} sources={sources} />}
      clearLabel="Take this filter off"
      onClear={() => onChange(FROM_ANYWHERE)}
      width="w-60"
    />
  );
}

/** Anywhere, Spectra itself, or one connection: the choices of the From chip and of View options. */
export function FromChoices({ value, onChange, sources }: FromChoice) {
  return (
    <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
      <DropdownMenuRadioItem value={FROM_ANYWHERE}>Anywhere</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value={FROM_SPECTRA}>Made or uploaded in Spectra</DropdownMenuRadioItem>
      {sources.length ? <DropdownMenuSeparator /> : null}
      {sources.map((source) => (
        <DropdownMenuRadioItem key={source.key} value={source.key}>
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="connected-tile connected-tile--small" style={{ "--tile-tint": sourceTint(source) } as React.CSSProperties}>
              <Icon name={source.glyph} size={11} />
            </span>
            <span className="truncate">{source.name}</span>
          </span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
