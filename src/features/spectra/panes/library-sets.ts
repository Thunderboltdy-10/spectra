import { create } from "zustand";

/*
 * Artifacts tiled side by side are one tab of the Library's. Where the tabs of
 * every page share one row (the top rail), that row learns of them here, and
 * asks for one here when the Library is not the page in front.
 */

/** `unit` is the work the tab shows, when it is one. */
export type LibrarySet = { id: string; label: string; unit?: string };

type State = {
  sets: LibrarySet[];
  /** The set in front, while the Library is. */
  front: string | null;
  /** A set someone asked to see or close before the Library was there to do it. */
  asked: { id: string; to: "show" | "close" } | null;
  /** Artifacts someone asked to see side by side, from any page. */
  making: readonly SetWork[] | null;
};

export type SetWork = { id: string; title: string; type?: string };

export const useLibrarySets = create<State>()(() => ({ sets: [], front: null, asked: null, making: null }));

export function reportLibrarySets(sets: LibrarySet[], front: string | null) {
  const now = useLibrarySets.getState();
  const same = now.front === front && now.sets.length === sets.length && now.sets.every((set, index) => set.id === sets[index]!.id && set.label === sets[index]!.label && set.unit === sets[index]!.unit);
  if (!same) useLibrarySets.setState({ sets, front });
  // An ask to show one stands until that one is in front: until then the Library behind it is not what was opened.
  if (front && now.asked?.id === front) setAnswered();
}
export const askForSet = (id: string, to: "show" | "close") => useLibrarySets.setState({ asked: { id, to } });
/** Closes the tab of a work that is no more. */
export function closeSetOfWork(unit: string) {
  const set = useLibrarySets.getState().sets.find((item) => item.unit === unit);
  if (set) askForSet(set.id, "close");
}
/** Opens artifacts side by side in a tab of their own, once the Library is there to do it. */
export const askForTiles = (works: readonly SetWork[]) => useLibrarySets.setState({ making: works });
export const tilesMade = () => useLibrarySets.setState({ making: null });
export const setAnswered = () => useLibrarySets.setState({ asked: null });
