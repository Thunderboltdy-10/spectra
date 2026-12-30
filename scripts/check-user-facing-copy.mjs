import fs from "node:fs";
import path from "node:path";
import { BANNED_WORDS } from "./banned-words.mjs";

const root = process.cwd();
const files = [
  "src/features/spectra/pages/spectra-shell.tsx",
  "src/features/spectra/pages/agent-library-shell.tsx",
  "src/features/spectra/components/artifact-studio.tsx",
  "src/components/layout/app-shell.tsx",
  "src/app/layout.tsx",
];

const forbidden = [
  /["'`]Works["'`]/g,
  /["'`]New work["'`]/gi,
  /["'`]Search works["'`]/gi,
  /["'`]Work type["'`]/gi,
  /["'`]Timetable(?: Items)?["'`]/g,
  />\s*Works\s*</g,
  />\s*Timetable\s*</g,
  /\bNo works\b/gi,
  /\bOpen saved work\b/gi,
  /\bSelect multiple works\b/gi,
];

const issues = [];
for (const relative of files) {
  const absolute = path.join(root, relative);
  const source = fs.readFileSync(absolute, "utf8");
  for (const pattern of forbidden) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) {
      const line = source.slice(0, match.index).split(/\r?\n/).length;
      issues.push(`${relative}:${line}: ${match[0]}`);
    }
  }
}

/* Every surface a student or teacher reads calls a made thing an "artifact"
   (or names its type), never a "work". These rules cover the places copy
   lives in UI code: JSX text, labelling attributes, toasts, failure fallbacks
   and command hints. "work" as a verb or as effort ("time for work") is fine;
   a counted work ("a work", "your works") is not. Operator diagnostics
   (superadmin), API routes, model prompts and tests are out of scope. */
/* A work is also a thing of its own now: one goal with the artifacts it needs
   (docs/product/WORK.md). Copy about that thing says so here, word for word. */
const ABOUT_WORKS = new Set([
  "That work isn't here any more.",
  "Continue a work",
  "See what is in progress, and open a work as it was left.",
  "Start or change a work",
  "Go on in a work's chat",
  "Every work has one lasting chat. Open it, start it afresh or go on in an earlier one.",
  // The sidebar's own list of them.
  "Work",
  "Start a work",
]);
const uiRoots = [
  "src/app",
  "src/components",
  "src/features/spectra/components",
  "src/features/spectra/pages",
  "src/features/spectra/commands",
  "src/features/spectra/runs",
];
const uiExcluded = [/[\\/]__tests__[\\/]/, /\.test\.tsx?$/, /[\\/]superadmin/, /^src[\\/]app[\\/]api[\\/]/];
const word =
  /\b(?:a|each|every|this|that|one|another|which|new|open|saved|shared|linked|live|whole)\s+work\b(?!\s*-?\s*(?:block|reference|session|time))|\b(?:the|your|my|their|these|those|all|no|any|some|other|recent|shared|saved|open|new|linked|live|his|her|our)\s+works\b|^\s*Works?\s*$/i;
// Strip template holes so `${work.title}` never counts as copy.
const text = (value) => value.replace(/\$\{[^}]*\}/g, "");
const uiRules = [
  {
    name: "JSX text",
    pattern: />([^<>{}]*)</g,
    test: (value) => /[A-Za-z]{2,} /.test(value.trim()) || /^\s*Works?\s*$/i.test(value),
  },
  {
    name: "label attribute",
    pattern: /\b(?:label|placeholder|title|aria-label|ariaLabel|alt|description|detail|hint|emptyLabel)\s*[=:]\s*\{?\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g,
    group: 2,
  },
  {
    name: "toast",
    pattern: /\btoast(?:\.\w+)?\(\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g,
    group: 2,
  },
  {
    name: "failure fallback",
    pattern: /\bfallback\s*:\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g,
    group: 2,
  },
  {
    name: "status sentence",
    pattern: /\bset(?:\w*Message|\w*Error|Status|Notice)\(\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g,
    group: 2,
  },
];

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(absolute);
    return /\.(tsx?|mjs)$/.test(entry.name) ? [absolute] : [];
  });
}

const banned = BANNED_WORDS;
const uiCopyRoots = [...uiRoots, "src/features/spectra"];
const seen = new Set();

for (const uiRoot of uiCopyRoots) {
  for (const absolute of walk(path.join(root, uiRoot))) {
    const relative = path.relative(root, absolute);
    if (seen.has(relative) || !/\.tsx$/.test(relative)) continue;
    seen.add(relative);
    // Admin pages follow the same names; only tests and API routes are out.
    if (uiExcluded.filter((pattern) => !String(pattern).includes("superadmin")).some((pattern) => pattern.test(relative))) continue;
    const source = fs.readFileSync(absolute, "utf8");
    for (const rule of uiRules) {
      rule.pattern.lastIndex = 0;
      for (const match of source.matchAll(rule.pattern)) {
        // The last strip is a hole cut short by a quote inside it: code, not copy.
        const value = text(match[rule.group ?? 1] ?? "").replace(/\$\{[^}]*$/, "");
        if (rule.name === "JSX text" && /=>|[;()]|&&|\|\||[`*]|\w\.\w+\[|^\s*\w+\.\w+\s*$/.test(value)) continue;
        // A JSON example in a placeholder is a data contract, not copy.
        if (/^\s*\{(?:\\n|\s)*"/.test(value)) continue;
        for (const name of banned) {
          if (!name.pattern.test(value)) continue;
          if (name.allow && name.allow.test(value)) continue;
          const line = source.slice(0, match.index).split(/\r?\n/).length;
          issues.push(`${relative}:${line}: ${rule.name}: "${name.name}" on screen: ${value.trim().replace(/\s+/g, " ").slice(0, 120)}`);
        }
      }
    }
  }
}

for (const uiRoot of uiRoots) {
  for (const absolute of walk(path.join(root, uiRoot))) {
    const relative = path.relative(root, absolute);
    if (uiExcluded.some((pattern) => pattern.test(relative))) continue;
    const source = fs.readFileSync(absolute, "utf8");
    for (const rule of uiRules) {
      rule.pattern.lastIndex = 0;
      for (const match of source.matchAll(rule.pattern)) {
        const value = text(match[rule.group ?? 1] ?? "");
        if (!word.test(value) || ABOUT_WORKS.has(value) || value.startsWith("Start a work from a goal or from artifacts")) continue;
        if (rule.test && !rule.test(value)) continue;
        // JSX text that is really code (generics, arrows) is not copy.
        if (rule.name === "JSX text" && /=>|[;()]|&&|\|\|/.test(value)) continue;
        const line = source.slice(0, match.index).split(/\r?\n/).length;
        issues.push(`${relative}:${line}: ${rule.name}: ${value.trim().replace(/\s+/g, " ").slice(0, 120)}`);
      }
    }
  }
}

if (issues.length) {
  console.error("User-facing legacy terminology found:\n" + issues.join("\n"));
  process.exit(1);
}
console.log("User-facing copy check passed.");
