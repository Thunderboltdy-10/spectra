import { expect, it } from "vitest";
import { convexSources, OPEN_FUNCTIONS, OPEN_ROUTES, routeSources, unguardedFunctions, unguardedRoutes } from "./access-decisions.mjs";

it("every public Convex function decides who may call it, or is open on purpose", () => {
  // A new one here needs a guard. If it really is for anyone, say why in OPEN_FUNCTIONS.
  expect(unguardedFunctions(convexSources()).sort()).toEqual(Object.keys(OPEN_FUNCTIONS).sort());
}, 60_000);

it("every route decides who may call it, or is open on purpose", () => {
  // A new one here needs a guard. If it really is for anyone, say why in OPEN_ROUTES.
  expect(unguardedRoutes(routeSources()).sort()).toEqual(Object.keys(OPEN_ROUTES).sort());
});

it("notices one that hands out whatever id it is given", () => {
  const helpers = {
    identityShared: `export async function getAuthenticatedActor(ctx) { return ctx.auth.getUserIdentity(); }`,
    people: `import { getAuthenticatedActor } from "./identityShared"; export async function mine(ctx) { return getAuthenticatedActor(ctx); }`,
    asked: `import { query } from "./functions"; import { mine } from "./people"; export const read = query({ handler: async (ctx) => mine(ctx) });`,
  };
  const reads = `async (ctx, args) => ctx.db.get(args.id)`;
  expect(unguardedFunctions({
    ...helpers,
    notes: `import { query, internalQuery } from "./functions"; export const read = query({ handler: ${reads} }); export const own = internalQuery({ handler: ${reads} });`,
    // The builder that counts use looks at who calls, and decides nothing.
    boxes: `import { mutation } from "./orgNodeMutation"; export const open = mutation({ handler: ${reads} });`,
    behind: `import { action } from "./functions"; export const go = action({ handler: async (ctx, args) => ctx.runQuery(internal.notes.own, args) });`,
  })).toEqual(["notes.read", "boxes.open", "behind.go"]);
  expect(unguardedRoutes({
    "api/a": `export async function GET() { await requireActor(); }`,
    "api/b": `export async function GET() {} export async function POST() { await requireActor(); }`,
    "api/c": `// requireActor() is for later\nexport async function GET() {}`,
  })).toEqual(["api/b GET", "api/c GET"]);
});
