import { nearestSnapSide, type SnapSide } from "../workbench/layout/split-tree";
import { spectraBus } from "../events";
import { embedInto } from "../components/pending-embeds";

/*
 * What the page open beside the Library does with artifacts carried onto it,
 * the same for both ways of dragging (organizer-drag.ts, shelf-gather.ts).
 * Let go near its edge they open side by side with it; anywhere further in, a
 * page that holds embeds shows them at that point.
 */
export type OpenPageDrop = { type: "embed"; hostId: string } | { type: "beside"; hostId: string; side: SnapSide };

export type CarriedWork = { id: string; title: string; type?: string };

/** How much of an open page, from its edge, lays what is dropped beside it instead of in it. */
const SNAP_BAND = 0.16;

/** Where artifacts let go at this point of the page would land, or null when the page has no use for them. */
export function openPageDropAt(under: Element | null, x: number, y: number, workIds: readonly string[]): OpenPageDrop | null {
  if (!workIds.length) return null;
  const page = under?.closest<HTMLElement>("[data-embed-host]");
  const embedHost = page?.dataset.embedHost;
  if (page && embedHost && !workIds.includes(embedHost)) {
    const box = page.getBoundingClientRect();
    const edge = Math.min((x - box.left) / box.width, (box.right - x) / box.width, (y - box.top) / box.height, (box.bottom - y) / box.height);
    if (edge > SNAP_BAND || !page.hasAttribute("data-snap-host")) return { type: "embed", hostId: embedHost };
  }
  const host = under?.closest<HTMLElement>("[data-snap-host]");
  const hostId = host?.dataset.snapHost;
  if (!host || !hostId || workIds.every((id) => id === hostId)) return null;
  return { type: "beside", hostId, side: nearestSnapSide(x, y, host.getBoundingClientRect()) };
}

const pageOf = (drop: OpenPageDrop) => {
  const key = drop.type === "embed" ? "embedHost" : "snapHost";
  return [...document.querySelectorAll<HTMLElement>("[data-embed-host],[data-snap-host]")].find((page) => page.dataset[key] === drop.hostId) ?? null;
};

let previewed: HTMLElement | null = null;

/** The page draws the preview itself, from an attribute, so the Library needs no hold on it. */
export function showOpenPageDrop(drop: OpenPageDrop | null) {
  const host = drop ? pageOf(drop) : null;
  if (previewed && previewed !== host) delete previewed.dataset.snapPreview;
  if (host) host.dataset.snapPreview = drop?.type === "beside" ? drop.side : "into";
  previewed = host;
}

export function dropOnOpenPage(drop: OpenPageDrop, works: readonly CarriedWork[], at: { x: number; y: number }) {
  if (drop.type === "beside") {
    const others = works.filter((work) => work.id !== drop.hostId);
    if (others.length) spectraBus.emit("work.tileBeside", { besideId: drop.hostId, side: drop.side, works: others });
    return;
  }
  // One is shown part or whole, as chosen; several go in whole, one after another.
  if (works.length === 1) void spectraBus.command("reference.add", { hostWorkId: drop.hostId, at, place: at, artifactId: works[0]!.id });
  else embedInto(drop.hostId, works.map(({ id }) => ({ artifactId: id })), false);
}
