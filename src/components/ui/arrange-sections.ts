/* A page put together by its person: which of its sections show, and in what order (Edit view). */

export type PageSection<Id extends string = string> = { id: Id; label: string; detail: string; shown: boolean };
export type SavedSection = { id: string; shown: boolean };

/** The saved arrangement applied to the sections there are: saved ones in their order, any new one where the page itself puts it. */
export function arrangeSections<Id extends string>(all: readonly PageSection<Id>[], saved: readonly SavedSection[]): PageSection<Id>[] {
  const known = new Map(all.map((section) => [section.id as string, section]));
  const kept = saved.filter((entry, index) => known.has(entry.id) && saved.findIndex((other) => other.id === entry.id) === index);
  const result = kept.map((entry) => entry.id as Id);
  all.forEach((section, index) => {
    if (result.includes(section.id)) return;
    // A section this person has not seen yet goes after the one it follows on the page as it comes.
    const after = all.slice(0, index).reverse().find((earlier) => result.includes(earlier.id));
    result.splice(after ? result.indexOf(after.id) + 1 : 0, 0, section.id);
  });
  const shownById = new Map(kept.map((entry) => [entry.id, entry.shown]));
  // Whoever turned everything off keeps an empty page when there is a new section.
  const emptied = shownById.size > 0 && ![...shownById.values()].includes(true);
  return result.map((id) => {
    const section = known.get(id)!;
    return { ...section, shown: shownById.get(id) ?? (!emptied && section.shown) };
  });
}
