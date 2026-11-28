import { createHash } from "node:crypto";

/*
 * The common shape a linked document is merged in (docs/connectors/README.md
 * "The merge"). A provider lens turns its file into regions, the document lens
 * here turns the Spectra editor's JSON into the same regions, and the base is
 * the list both sides last agreed on. Regions carry the provider's ids, so a
 * block keeps its identity however either side moves things around.
 */

export type Span = {
  text: string;
  bold?: true;
  italic?: true;
  strike?: true;
  underline?: true;
  code?: true;
  /** A provider colour name (Notion's: "red", "blue", …). */
  color?: string;
  /** A provider background colour name. */
  highlight?: string;
  link?: string;
  /** An inline equation; `text` holds the same LaTeX. */
  equation?: true;
};

export type RegionType =
  | "paragraph" | "heading" | "quote" | "divider" | "bulleted" | "numbered" | "todo" | "callout" | "code"
  | "equation" | "table" | "image"
  /** The provider's, shown read-only in Spectra, never written. */
  | "preserved"
  /** Spectra's own, never sent. */
  | "extension";

export type TableRow = { id: string; cells: Span[][] };

export type Region = {
  id: string;
  type: RegionType;
  spans?: Span[];
  level?: number;
  checked?: boolean;
  language?: string;
  tone?: "info" | "warning" | "tip";
  expression?: string;
  rows?: TableRow[];
  header?: boolean;
  url?: string;
  /** The provider holds something here Spectra can't edit (a mention, a synced block). */
  readOnly?: true;
  /** A preserved region's name, as Spectra shows it. */
  label?: string;
  children?: Region[];
  /** An extension region's editor node, carried verbatim. */
  node?: unknown;
};

export type RegionBase = { version: 1; title: string; regions: Region[] };

export const EMPTY_BASE: RegionBase = { version: 1, title: "", regions: [] };

// ------------------------------------------------------------- identity

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const sameRegion = (left: object | undefined, right: object | undefined) =>
  !!left && !!right && canonical(left) === canonical(right);

/** A region minus its children: what one block write changes. */
export const ownPart = (region: Region) => canonical({ ...region, children: undefined, rows: undefined });

export function baseHash(base: RegionBase) {
  return createHash("sha256").update(canonical(base)).digest("base64url");
}

/** Adjacent spans with the same marks become one; empty ones go. */
export function normalizeSpans(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = out[out.length - 1];
    if (last && !last.equation && !span.equation && canonical({ ...last, text: "" }) === canonical({ ...span, text: "" }))
      out[out.length - 1] = { ...last, text: last.text + span.text };
    else out.push({ ...span });
  }
  return out;
}

export const spansText = (spans: Span[] | undefined) => (spans ?? []).map((span) => span.text).join("");

// ---------------------------------------------------------------- merge

export type MergeResult<T extends { id: string } = Region> = {
  regions: T[];
  /** Regions both sides changed differently: the remote's version was kept. */
  conflicts: string[];
  localChanged: boolean;
  remoteChanged: boolean;
};

function lcs(left: string[], right: string[]) {
  const table = Array.from({ length: left.length + 1 }, () => new Array<number>(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1)
    for (let j = right.length - 1; j >= 0; j -= 1)
      table[i]![j] = left[i] === right[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const out: string[] = [];
  for (let i = 0, j = 0; i < left.length && j < right.length; ) {
    if (left[i] === right[j]) {
      out.push(left[i]!);
      i += 1;
      j += 1;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return out;
}

/** The ids two orders share, in an order both keep. */
export function commonOrder(left: string[], right: string[]) {
  if (left.length * right.length > 4_000_000) {
    // Too long for a table: keep the ids in the left order that also appear
    // in the right one in increasing position.
    const position = new Map(right.map((id, index) => [id, index]));
    let last = -1;
    return left.filter((id) => {
      const at = position.get(id);
      if (at === undefined || at < last) return false;
      last = at;
      return true;
    });
  }
  return lcs(left, right);
}

function sameOrder(base: Array<{ id: string }>, side: Array<{ id: string }>) {
  const present = new Set(side.map((region) => region.id));
  const baseIds = base.map((region) => region.id).filter((id) => present.has(id));
  const inBase = new Set(baseIds);
  const sideIds = side.map((region) => region.id).filter((id) => inBase.has(id));
  return baseIds.length === sideIds.length && baseIds.every((id, index) => id === sideIds[index]);
}

/**
 * Three-way merge by region id, one level deep (a region's children travel
 * with it). One side changed: that side. Both changed differently: the
 * remote, and the region is reported. An edit beats a delete, so nobody's
 * typing disappears because the other side removed the block.
 */
export function mergeRegions<T extends { id: string }>(base: T[], local: T[], remote: T[]): MergeResult<T> {
  const B = new Map(base.map((region) => [region.id, region]));
  const L = new Map(local.map((region) => [region.id, region]));
  const R = new Map(remote.map((region) => [region.id, region]));
  const conflicts: string[] = [];
  const chosen = new Map<string, T>();
  let localChanged = false;
  let remoteChanged = false;
  for (const id of new Set([...B.keys(), ...L.keys(), ...R.keys()])) {
    const b = B.get(id);
    const l = L.get(id);
    const r = R.get(id);
    if (b) {
      const lSame = sameRegion(l, b);
      const rSame = sameRegion(r, b);
      if (!lSame) localChanged = true;
      if (!rSame) remoteChanged = true;
      if (l && r) {
        if (lSame) chosen.set(id, r);
        else if (rSame || sameRegion(l, r)) chosen.set(id, l);
        else {
          chosen.set(id, r);
          conflicts.push(id);
        }
      } else if (l && !r) {
        // The remote removed it: gone, unless Spectra edited it meanwhile.
        if (!lSame) {
          chosen.set(id, l);
          conflicts.push(id);
        }
      } else if (!l && r) {
        if (!rSame) {
          chosen.set(id, r);
          conflicts.push(id);
        }
      }
    } else if (l && r) {
      localChanged = true;
      remoteChanged = true;
      chosen.set(id, sameRegion(l, r) ? l : r);
      if (!sameRegion(l, r)) conflicts.push(id);
    } else if (l) {
      localChanged = true;
      chosen.set(id, l);
    } else if (r) {
      remoteChanged = true;
      chosen.set(id, r);
    }
  }
  if (!sameOrder(base, local)) localChanged = true;
  if (!sameOrder(base, remote)) remoteChanged = true;

  // The order: the remote's if it reordered anything, else Spectra's. The
  // other side's additions go after the block they followed there.
  const remoteLeads = !sameOrder(base, remote);
  const lead = remoteLeads ? remote : local;
  const follow = remoteLeads ? local : remote;
  const order: string[] = lead.map((region) => region.id).filter((id) => chosen.has(id));
  const placed = new Set(order);
  for (let index = 0; index < follow.length; index += 1) {
    const id = follow[index]!.id;
    if (placed.has(id) || !chosen.has(id)) continue;
    let anchor = -1;
    for (let back = index - 1; back >= 0; back -= 1) {
      const at = order.indexOf(follow[back]!.id);
      if (at >= 0) {
        anchor = at;
        break;
      }
    }
    order.splice(anchor + 1, 0, id);
    placed.add(id);
  }
  // Kept by an edit-beats-delete on the lead side's missing ids.
  for (const id of chosen.keys()) if (!placed.has(id)) order.push(id);
  return { regions: order.map((id) => chosen.get(id)!), conflicts, localChanged, remoteChanged };
}

/** Swaps ids a provider assigned for the ones Spectra made up, everywhere in a tree. */
export function remapRegions(regions: Region[], ids: Map<string, string>): Region[] {
  if (!ids.size) return regions;
  return regions.map((region) => ({
    ...region,
    id: ids.get(region.id) ?? region.id,
    ...(region.rows ? { rows: region.rows.map((row) => ({ ...row, id: ids.get(row.id) ?? row.id })) } : {}),
    ...(region.children ? { children: remapRegions(region.children, ids) } : {}),
  }));
}

/** What a provider holds: the regions minus Spectra's own. */
export function providerRegions(regions: Region[]): Region[] {
  return regions
    .filter((region) => region.type !== "extension")
    .map((region) => (region.children ? { ...region, children: providerRegions(region.children) } : region));
}
