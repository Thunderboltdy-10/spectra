import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { catalogCommand } from "../../commands/ai-reach";
import { APP_PAGES, DEVELOPMENT_ROUTES, OBJECT_MENUS, placementsOf } from "..";
import { BANNED_WORDS } from "../../../../../scripts/banned-words.mjs";

/*
 * `check:app-map` (07): the gate that keeps the App Map true. This half reads
 * the code; the rendered half (every placed target found on its page, against
 * a running app) is scripts/local/app-map-targets.js, run with playwright-cli.
 */

const root = path.resolve(__dirname, "../../../../..");

function walk(directory: string, keep: (name: string) => boolean): string[] {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(absolute, keep);
    return keep(entry.name) ? [absolute] : [];
  });
}

/** Every page route under src/app, with route groups removed: /(app)/library -> /library. */
function appRoutes(): string[] {
  const app = path.join(root, "src/app");
  return walk(app, (name) => name === "page.tsx").map((file) => {
    const route = path
      .relative(app, path.dirname(file))
      .split(path.sep)
      .filter((segment) => segment && !/^\(.*\)$/.test(segment))
      .join("/");
    return `/${route}`;
  });
}

const manifestRoutes = new Set(APP_PAGES.flatMap((page) => [page.route, ...(page.aliases ?? [])]));
const developmentRoutes = new Set<string>(DEVELOPMENT_ROUTES);

/** Command ids put on controls in the code: `command="x"`, `command: "x"` in a bar, `commandTarget("x")`. */
function placedTargets(): { id: string; at: string }[] {
  const found: { id: string; at: string }[] = [];
  const patterns = [/\bcommand(?:=|:\s*)"([^"]+)"/g, /commandTarget\([^)]*?"([^"]+)"/g, /data-spectra-target="([^"$]+)"/g];
  for (const file of walk(path.join(root, "src"), (name) => name.endsWith(".tsx"))) {
    if (file.includes(`${path.sep}__tests__${path.sep}`)) continue;
    const source = fs.readFileSync(file, "utf8");
    for (const pattern of patterns) {
      for (const match of source.matchAll(pattern)) {
        const line = source.slice(0, match.index).split("\n").length;
        found.push({ id: match[1]!, at: `${path.relative(root, file)}:${line}` });
      }
    }
  }
  return found;
}

/** A line of copy that uses a name never shown on screen (docs/WORKSPACE.md, "Words"). */
const offScript = (text: string) => BANNED_WORDS.some((word) => word.pattern.test(text) && !word.allow?.test(text));

describe("check:app-map", () => {
  it("has a manifest for every route, and a route for every manifest", () => {
    const routes = appRoutes();
    expect(routes.length).toBeGreaterThan(20);
    const missingManifest = routes.filter((route) => route !== "/" && !developmentRoutes.has(route) && !manifestRoutes.has(route));
    expect(missingManifest, "routes with no App Map manifest or alias").toEqual([]);
    const existing = new Set(routes);
    const missingRoute = [...manifestRoutes].filter((route) => route !== "/" && !existing.has(route));
    expect(missingRoute, "manifest routes or aliases with no page").toEqual([]);
  });

  it("declares every placed action and object menu command in the catalog", () => {
    const placed = APP_PAGES.flatMap((page) => (page.actions ?? []).map((action) => ({ page: page.id, command: action.command })));
    const menus = OBJECT_MENUS.flatMap((menu) => menu.items.map((item) => ({ page: `menu:${menu.type}`, command: item.command })));
    const undeclared = [...placed, ...menus].filter((entry) => !catalogCommand(entry.command));
    expect(undeclared, "commands placed in the App Map but missing from the catalog").toEqual([]);
  });

  it("gives every section an action places a home on its page", () => {
    const broken = APP_PAGES.flatMap((page) =>
      (page.actions ?? [])
        .filter((action) => action.section && !page.sections?.some((section) => section.id === action.section))
        .map((action) => `${page.id}: ${action.command} -> #${action.section}`),
    );
    expect(broken).toEqual([]);
  });

  it("puts no command target on a control without a manifest entry", () => {
    const targets = placedTargets().filter((target) => !target.id.startsWith("/"));
    expect(targets.length).toBeGreaterThan(5);
    const unplaced = targets.filter((target) => !catalogCommand(target.id) || placementsOf(target.id).length === 0);
    expect(unplaced.map((target) => `${target.at}: ${target.id}`), "controls naming a command the App Map doesn't place").toEqual([]);
  });

  it("keeps manifest text in the product's words", () => {
    const texts = APP_PAGES.flatMap((page) => [
      page.title,
      page.purpose,
      ...(page.sections ?? []).flatMap((section) => [section.title, section.purpose]),
      ...(page.intro?.lines ?? []),
      ...(page.help ?? []).flatMap((entry) => [entry.question, entry.answer]),
      ...(page.hints ?? []).map((hint) => hint.text),
    ]);
    const banned = texts.filter(offScript);
    expect(banned).toEqual([]);
    // Sentence case: no Title Case Headings.
    const titleCase = APP_PAGES.flatMap((page) => [page.title, ...(page.sections ?? []).map((section) => section.title)]).filter((title) =>
      /^[A-Z][a-z]+(?: [A-Z][a-z]+){2,}$/.test(title),
    );
    expect(titleCase).toEqual([]);
  });

  it("explains each page with what it actually places (08)", () => {
    // Hints are rare: at most eight in the whole app, each on a button its page places.
    const hints = APP_PAGES.flatMap((page) => page.hints ?? []);
    expect(hints.length).toBeLessThanOrEqual(8);
    const placedHere = (page: (typeof APP_PAGES)[number], command: string) => (page.actions ?? []).some((action) => action.command === command);
    const unplaced = APP_PAGES.flatMap((page) =>
      [...(page.hints ?? []).map((hint) => hint.command), ...(page.intro?.show ?? []), ...(page.help ?? []).flatMap((entry) => entry.show ?? [])]
        .filter((command) => !placedHere(page, command))
        .map((command) => `${page.id}: ${command}`),
    );
    expect(unplaced, "Show me and hints name actions their page places").toEqual([]);
    // Every rail page introduces itself the first time it opens.
    const silent = APP_PAGES.filter((page) => page.rail && !page.intro).map((page) => page.id);
    expect(silent).toEqual([]);
    const long = APP_PAGES.flatMap((page) => page.intro?.lines ?? []).filter((line) => line.length > 110);
    expect(long, "intro lines fit on one line of the intro").toEqual([]);
  });
});
