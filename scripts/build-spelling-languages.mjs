/*
 * Builds `public/spelling/<lang>.txt`, the packed word forms proofing reads for
 * a language other than English (src/features/spectra/writing/proofing).
 *
 *   npm pack dictionary-es dictionary-fr          (unpack each somewhere)
 *   node scripts/build-spelling-languages.mjs es <dictionary-es/package> fr <dictionary-fr/package>
 *
 * Every form the Hunspell dictionary allows is expanded once here (with nspell,
 * MIT), so the browser never runs the affix rules: they take half a gigabyte for
 * French. Spanish is used under MPL-1.1 and French under MPL-2.0 (wooorm/dictionaries);
 * their licences are copied beside the lists. Portuguese is left out: expanding
 * it takes minutes and the list would be too large to send.
 */
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import nspell from "nspell";

const BLOCK = 32;
const ZERO = 48;

function packWords(sorted) {
  const lines = [];
  let previous = "";
  sorted.forEach((word, index) => {
    let shared = 0;
    if (index % BLOCK !== 0) {
      const most = Math.min(previous.length, word.length, 60);
      while (shared < most && previous[shared] === word[shared]) shared += 1;
    }
    lines.push(String.fromCharCode(ZERO + shared) + word.slice(shared));
    previous = word;
  });
  return lines.join("\n");
}

const args = process.argv.slice(2);
if (!args.length || args.length % 2) throw new Error("usage: build-spelling-languages <lang> <dictionary package> ...");
for (let at = 0; at < args.length; at += 2) {
  const [lang, dir] = [args[at], args[at + 1]];
  const spell = nspell(readFileSync(join(dir, "index.aff")), readFileSync(join(dir, "index.dic")));
  const words = [...new Set(Object.keys(spell.data).filter((word) => /^[\p{L}'’-]+$/u.test(word) && word.length < 40))].sort();
  const text = packWords(words);
  writeFileSync(`public/spelling/${lang}.txt`, text);
  copyFileSync(join(dir, "license"), `public/spelling/${lang}-LICENSE.txt`);
  console.log(`${lang}: ${words.length} forms, ${Math.round(text.length / 1024)} KB`);
}
