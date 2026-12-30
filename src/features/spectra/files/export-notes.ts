/*
 * What a file could not hold, gathered while it is made and said once after it,
 * in one plain line. The same thing lost many times is said once with its count.
 */

export type ExportNotes = {
  /** A thing lost or changed: "a video", "videos", "left out". Counted when it comes again; the same `id` counts once. A fate that differs by number says both: "[a picture|pictures] in the file". */
  add: (one: string, many: string, fate: string, id?: string) => void;
  /** A whole sentence, for what has no count. */
  say: (sentence: string) => void;
  /** Everything said, a sentence each. */
  list: () => string[];
};

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

export function exportNotes(): ExportNotes {
  const counted = new Map<string, { one: string; many: string; fate: string; ids: Set<string> }>();
  const said = new Set<string>();
  return {
    add(one, many, fate, id) {
      const key = `${many}|${fate}`;
      const seen = counted.get(key) ?? { one, many, fate, ids: new Set<string>() };
      seen.ids.add(id ?? `#${seen.ids.size}`);
      counted.set(key, seen);
    },
    say: (sentence) => void said.add(sentence),
    list() {
      // Things with the same fate share a sentence: "2 videos and 1 sound were left out."
      const fates = new Map<string, { things: string[]; count: number }>();
      for (const { one, many, fate, ids } of counted.values()) {
        const told = fates.get(fate) ?? { things: [], count: 0 };
        told.things.push(ids.size === 1 ? one : `${ids.size} ${many}`);
        told.count += ids.size;
        fates.set(fate, told);
      }
      const sentences = [...fates].map(([fate, { things, count }]) => {
        const text = `${LIST.format(things)} ${count === 1 ? "is" : "are"} ${fate.replace(/\[([^|\]]*)\|([^\]]*)\]/g, (_, one: string, many: string) => (count === 1 ? one : many))}.`;
        return `${text[0]!.toUpperCase()}${text.slice(1)}`;
      });
      return [...sentences, ...said];
    },
  };
}
