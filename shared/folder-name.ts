/*
 * What a folder made of several things is called until someone names it: the
 * words their names share ("Market failure essay" and "Notes on market
 * failure" make "Market failure"), or else the first thing's own name, cut to
 * a few words. Always a suggestion, ready to change.
 */

const JOINING = new Set(
  "a an and at by copy de del der des die el en et final for from in la las le les los my new notes of on or page plan the to un una und untitled version with y".split(" "),
);
const LONGEST_RUN = 5;

function wordsOf(name: string) {
  return name
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .split(/[\s_,:;()[\]–—|/\\]+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);
}

const carriesMeaning = (word: string) => word.length >= 3 && !/^\d+$/.test(word) && !JOINING.has(word.toLowerCase());

export function suggestFolderName(names: readonly string[]) {
  const all = names.map(wordsOf);
  const lowered = all.map((words) => ` ${words.join(" ").toLowerCase()} `);
  // Shared by at least two of them, and by at least half.
  const enough = Math.max(2, Math.ceil(names.length / 2));
  let best: string[] = [];
  for (const words of all)
    for (let from = 0; from < words.length; from += 1)
      for (let to = Math.min(words.length, from + LONGEST_RUN); to > from + best.length; to -= 1) {
        const run = words.slice(from, to);
        if (!carriesMeaning(run[0]!) || !carriesMeaning(run.at(-1)!)) continue;
        if (lowered.filter((name) => name.includes(` ${run.join(" ").toLowerCase()} `)).length < enough) continue;
        best = run;
        break;
      }
  const chosen = best.length ? best : (all[0] ?? []).slice(0, 4);
  const name = chosen.join(" ").slice(0, 80).trim();
  return name ? name[0]!.toUpperCase() + name.slice(1) : "New folder";
}
