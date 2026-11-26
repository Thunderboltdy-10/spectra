/*
 * Builds `public/spelling/en.txt`, the word list autocorrect reads.
 *
 *   npm pack wordlist-english an-array-of-english-words   (unpack both somewhere)
 *   npx tsx scripts/build-spelling.ts <wordlist-english/package> <an-array-of-english-words/package>
 *
 * The first (SCOWL, Copyright 2000-2016 Kevin Atkinson, free to use with that
 * notice) says which words there are and how common they are. From the second
 * (MIT) come only the rare words that would otherwise be taken for a slip of a
 * common one, so that they are left alone.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { certain, WordList } from "../src/features/spectra/writing/spelling";

const [scowl, rare] = process.argv.slice(2);
if (!scowl || !rare) throw new Error("usage: build-spelling <wordlist-english> <an-array-of-english-words>");

const TIERS = ["10", "20", "35", "40", "50", "55", "60", "70"];
// What students write that no general list holds.
const OWN = "ai app apps online offline email emails wifi website websites laptop smartphone toolbar username login dropdown screenshot google youtube spectra managebac onenote powerpoint excel ib ee tok cas ia extracurricular organelle organelles eukaryote eukaryotes prokaryote prokaryotes polymerase helicase ligase amylase lipase protease catalase titration titrand titrant moles molarity allele alleles codon codons intron exon kinesthetic bourgeoisie proletariat intertextuality juxtaposition epistemic epistemological heuristics paywall dataset datasets bitmask boolean subarray hashmap".split(" ");
const words = new Map<string, number>();
for (const file of readdirSync(scowl)) {
  const tier = TIERS.indexOf(/-(\d+)\.json$/.exec(file)?.[1] ?? "");
  if (tier < 0) continue;
  for (const word of JSON.parse(readFileSync(join(scowl, file), "utf8")) as string[]) {
    const plain = word.toLowerCase();
    if (/^[a-z']+$/.test(plain)) words.set(plain, Math.min(words.get(plain) ?? 9, tier));
  }
}
for (const word of OWN) if (!words.has(word)) words.set(word, 5);
// Letters on their own, and a few the list keeps that are only ever slips here.
for (const word of ["teh", "adn", "thier", "wich", "hte", "ot", "fo"]) words.delete(word);

const write = () => [...words].sort(([a], [b]) => (a < b ? -1 : 1)).map(([word, tier]) => word + tier).join("\n");
const list = new WordList(write());
let kept = 0;
for (const word of JSON.parse(readFileSync(join(rare, "index.json"), "utf8")) as string[]) {
  if (words.has(word) || !certain(list, word)) continue;
  words.set(word, 9);
  kept += 1;
}
const text = write();
writeFileSync("public/spelling/en.txt", text);
console.log(`${words.size} words (${kept} rare ones left alone), ${Math.round(text.length / 1024)} KB`);
