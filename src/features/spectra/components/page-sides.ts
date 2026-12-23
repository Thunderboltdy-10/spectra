import { spectraObjectKey, useSpectraContextStore, type SpectraOpenObject } from "@/stores/spectra-context-store";
import { artifactIdFromSpectraLocation } from "../pages/shell-location";

/*
 * Each page keeps what it has open: its works beside it, its tabs, the thread
 * in its Side, and which one is in front. Moving to another page puts them
 * away and brings back that page's own, so going through pages changes none of
 * them, and something closed stays closed.
 */

type Kept = { objects: SpectraOpenObject[]; active: string | null; threadId?: string };
type Stored = { page: string | null; kept: Record<string, Kept> };

const STORE = "spectra.context.pages.v1";
const PLACES = "spectra:page-places:v1";
const NOTHING: Kept = { objects: [], active: null };

/** The page an address is on: the Library and its workspaces are one, a page and its sub-pages too. */
export function pageOf(pathname: string) {
  const first = pathname.split("/")[1] ?? "";
  if (first === "workspace") return "library";
  if (first === "chat") return "home";
  if (first === "managebac") return "school";
  return first || "home";
}

function read(): Stored {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORE) ?? "null") as Stored | null;
    if (saved && typeof saved === "object" && saved.kept && typeof saved.kept === "object")
      return { page: typeof saved.page === "string" ? saved.page : null, kept: saved.kept };
  } catch {
    // Nothing kept: pages start with nothing open.
  }
  return { page: null, kept: {} };
}

function write(value: Stored) {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(value));
  } catch {
    // Storage full or blocked: what is open stays with the page in view.
  }
}

/** The page this browser tab is on; other tabs may be on others. */
let shown: string | null = null;

const threadIn = (search: string) => new URLSearchParams(search).get("threadId") ?? undefined;

/** The thread on Home, which is what its works were open beside. */
let homeThread: string | undefined;
export function noteHomeThread(threadId: string | undefined) {
  homeThread = threadId;
}

let dropped: string | null = null;
/** Leaving this page closes the work in it, without the page under it showing first. */
export function closeOnLeaving(workId: string) {
  dropped = workId;
}

let carried: SpectraOpenObject | null = null;
/** A thread growing to its own page takes the work beside it along. */
export function carryWorkBeside() {
  const { openObjects } = useSpectraContextStore.getState();
  carried = openObjects.find((row) => row.type === "artifact" && row.presentation === "split") ?? null;
}

/** Called as a page comes up, before it draws. */
export function showPage(pathname: string, search: string) {
  const page = pageOf(pathname);
  const stored = read();
  const before = shown ?? stored.page;
  shown = page;
  if (before === page) return;
  const state = useSpectraContextStore.getState();
  // What was open before pages kept their own is the Library's, where its tabs are.
  const leaving = before ?? "library";
  const objects = state.openObjects.filter((row) => !(row.type === "artifact" && row.id === dropped));
  dropped = null;
  const kept: Record<string, Kept> = {
    ...stored.kept,
    [leaving]: {
      objects,
      active: objects.some((row) => spectraObjectKey(row) === state.activeOpenObjectKey) ? state.activeOpenObjectKey : null,
      ...(leaving === "home" && homeThread ? { threadId: homeThread } : {}),
    },
  };
  write({ page, kept });
  let next = kept[page] ?? NOTHING;
  // Beside a thread on Home stands what that thread had, not another's.
  if (page === "home" && next.threadId !== threadIn(search)) next = NOTHING;
  let objectsHere = next.objects;
  let active = next.active;
  if (carried) {
    const taken = carried;
    carried = null;
    active = spectraObjectKey(taken);
    objectsHere = [...objectsHere.filter((row) => spectraObjectKey(row) !== active), taken];
  }
  if (page === "library" && active?.startsWith("artifact:")) {
    // The address names the work in front; with none named, the page is.
    const named = artifactIdFromSpectraLocation(pathname, search);
    if (active !== (named ? spectraObjectKey({ type: "artifact", id: named }) : null)) active = null;
  }
  useSpectraContextStore.setState((current) => ({
    openObjects: objectsHere,
    tileArtifactIds: objectsHere.filter((row) => row.presentation === "tile").map((row) => row.id),
    activeOpenObjectKey: active,
    revision: current.revision + 1,
  }));
}

function places(): Record<string, string> {
  try {
    return JSON.parse(window.sessionStorage.getItem(PLACES) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** Called before any press in the app, so leaving a page knows where it was. */
export function rememberPagePlace() {
  const { pathname, search } = window.location;
  const page = pageOf(pathname);
  try {
    window.sessionStorage.setItem(PLACES, JSON.stringify({ ...places(), [page]: pathname + search }));
  } catch {
    // Pages open at their start.
  }
}

/** An artifact closed from another page is not open on the Library's either. */
export function forgetOpenWork(workId: string) {
  const { page, kept } = read();
  const next = Object.fromEntries(
    Object.entries(kept).map(([key, held]) => [key, { ...held, objects: held.objects.filter((row) => !(row.type === "artifact" && row.id === workId)) }]),
  );
  write({ page, kept: next });
}

/** Where a page was left in this sitting. */
export function pagePlace(page: string) {
  return places()[page] ?? null;
}
