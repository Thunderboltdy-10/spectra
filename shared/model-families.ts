/*
 * What no program tells about its models: which families a maker has, which is
 * strong and which is cheap, and which one a person means who only names the
 * maker (docs/ai/HARNESS.md, "Which models there are"). What an account may use
 * comes from Codex and Claude Code themselves; this only orders it.
 *
 * It ships with the code. A newer one can be put on our own server without a
 * release (convex/aiModels.ts), and is read by `newerFamilies`: anything that
 * isn't whole and newer is left alone.
 */

export type Maker = "spectra" | "claude" | "codex";
/** A maker whose models run on the person's own plan, through its program on their computer. */
export type PlanMaker = Exclude<Maker, "spectra">;
export const PLAN_MAKERS = ["claude", "codex"] as const satisfies readonly PlanMaker[];

export type Family = {
  /** As it stands in a model's name: "opus", "sol". */
  id: string;
  name: string;
  /** What to ask for while the program hasn't said what it has, and what that is called. */
  newest: { id: string; name: string };
};
export type MakerFamilies = {
  /** Strongest first. A limit goes on with the next one down. */
  families: Family[];
  /** For someone who chose the maker and no model, where the maker suggests none. */
  usual: string;
  /** For plain gathering and sorting. */
  cheap: string;
};
export type FamilyList = { version: 1; updatedAt: string; makers: Record<PlanMaker, MakerFamilies> };

const claude = (id: string, name: string, version: string): Family => ({ id, name, newest: { id, name: `${name} ${version}` } });
const codex = (id: string, name: string, version: string): Family => ({ id, name, newest: { id: `gpt-${version}-${id}`, name: `GPT-${version} ${name}` } });

export const SHIPPED_FAMILIES: FamilyList = {
  version: 1,
  updatedAt: "2026-12-29T12:00:00Z",
  makers: {
    // Claude Code takes a family's name for its newest model, so a choice follows its updates.
    claude: { families: [claude("fable", "Fable", "5.2"), claude("opus", "Opus", "5.6"), claude("sonnet", "Sonnet", "5.6"), claude("haiku", "Haiku", "5.5")], usual: "opus", cheap: "haiku" },
    codex: { families: [codex("astra", "Astra", "6.3"), codex("sol", "Sol", "6.2"), codex("terra", "Terra", "6.1"), codex("luna", "Luna", "6")], usual: "astra", cheap: "luna" },
  },
};

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const isName = (value: unknown): value is string => typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= 60;

function readMaker(value: unknown): MakerFamilies | null {
  const row = (value ?? {}) as Partial<MakerFamilies>;
  if (!Array.isArray(row.families) || !row.families.length || row.families.length > 24) return null;
  const families: Family[] = [];
  for (const each of row.families as Array<Partial<Family> | null>) {
    if (!each || typeof each.id !== "string" || !ID.test(each.id) || !isName(each.name) || typeof each.newest?.id !== "string" || !MODEL_ID.test(each.newest.id) || !isName(each.newest.name)) return null;
    if (families.some((known) => known.id === each.id)) return null;
    families.push({ id: each.id, name: each.name, newest: { id: each.newest.id, name: each.newest.name } });
  }
  const has = (id: unknown): id is string => families.some((family) => family.id === id);
  return has(row.usual) && has(row.cheap) ? { families, usual: row.usual, cheap: row.cheap } : null;
}

/** A list from outside the code, or null when any of it isn't right. */
export function readFamilies(value: unknown): FamilyList | null {
  let row = value;
  if (typeof value === "string") {
    try {
      row = JSON.parse(value);
    } catch {
      return null;
    }
  }
  const list = (row ?? {}) as { version?: unknown; updatedAt?: unknown; makers?: Record<string, unknown> };
  if (list.version !== 1 || typeof list.updatedAt !== "string" || !Number.isFinite(Date.parse(list.updatedAt))) return null;
  const [claudes, codexes] = [readMaker(list.makers?.claude), readMaker(list.makers?.codex)];
  return claudes && codexes ? { version: 1, updatedAt: list.updatedAt, makers: { claude: claudes, codex: codexes } } : null;
}

/** The newer of what is known and what came; never an older or a broken one. */
export function newerFamilies(known: FamilyList, came: unknown): FamilyList {
  const read = readFamilies(came);
  return read && Date.parse(read.updatedAt) > Date.parse(known.updatedAt) ? read : known;
}
