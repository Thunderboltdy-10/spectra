import { claudeWindows, codexWindows } from "../../../../../shared/plan-windows";
import type { UsedWindow } from "../../../../../shared/models";
import type { ProgramUpdate, SubscriptionUsage } from "../use-agent-runtime";
import { inOrder } from "../thinking-levels";

/*
 * What Codex and Claude Code say of themselves, read: their models, what is
 * left of the plan, and how the copy on that computer stands. Spectra for
 * desktop passes it on as the program said it (bridge agent_relay/standing.rs),
 * so what changes in a program's words changes here, with no new desktop app.
 */

export type RuntimeModel = { id: string; label: string; /** The thinking levels it has, lowest first. */ levels?: string[]; /** The one the program's maker suggests. */ recommended?: boolean };

export type RuntimeProviderStatus = {
  state: "ready" | "signed-out" | "not-installed" | "no-bridge" | "error";
  plan?: string;
  /** It runs on an API key, billed apart from any plan. */
  apiKey?: boolean;
  /** The CLI's version, read from its own answer, so any Bridge reports it. */
  version?: string;
  usage?: SubscriptionUsage;
  /** When its maker last said what is left, in milliseconds. */
  usageAt?: number;
  models: RuntimeModel[];
  /** The copy on that computer, and how an update of it goes. Absent from an older Spectra for desktop. */
  update?: ProgramUpdate;
};

/** Codex names itself and its version in `userAgent` ("codex_cli_rs/0.173.0 (…)"). */
export function codexVersion(initialized: Record<string, unknown>) {
  const agent = typeof initialized.userAgent === "string" ? initialized.userAgent : "";
  return /\/(\d+\.\d+\.\d+)/.exec(agent)?.[1];
}

/**
 * Only the newest of each model family: GPT-6.1-Sol stands for GPT-6-Sol and
 * GPT-5.6-Sol. A family is the name with its version numbers taken out, and
 * the newest has the highest numbers, read left to right. Order is kept.
 */
export function newestInEachFamily<T extends { id: string }>(models: readonly T[]): T[] {
  const version = (id: string) => (id.match(/\d+(?:\.\d+)*/g) ?? []).flatMap((run) => run.split(".").map(Number));
  const family = (id: string) => id.toLowerCase().replace(/\d+(?:\.\d+)*/g, "#");
  const newer = (a: number[], b: number[]) => {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const difference = (a[index] ?? 0) - (b[index] ?? 0);
      if (difference) return difference > 0;
    }
    return false;
  };
  const newest = new Map<string, T>();
  for (const model of models) {
    const kept = newest.get(family(model.id));
    if (!kept || newer(version(model.id), version(kept.id))) newest.set(family(model.id), model);
  }
  const shown = new Set(newest.values());
  return models.filter((model) => shown.has(model));
}

/** The plan's own session and week, and beside them every window there is. */
function usageOf(windows: UsedWindow[]): SubscriptionUsage {
  const own = (span: UsedWindow["span"]) => {
    const found = windows.find((window) => window.span === span && !window.family);
    return found && { usedPercent: found.usedPercent, ...(found.resetsAt ? { resetsAt: found.resetsAt } : {}) };
  };
  const [fiveHour, weekly] = [own("session"), own("week")];
  return { ...(fiveHour ? { fiveHour } : {}), ...(weekly ? { weekly } : {}), windows };
}

export const codexUsage = (limits: unknown) => usageOf(codexWindows(limits));
export const claudeUsage = (limits: unknown) => usageOf(claudeWindows(limits));

/** `model/list` of Codex. */
export function newestCodexModels(rows: unknown): RuntimeModel[] {
  type Row = { id?: string; model?: string; displayName?: string; hidden?: boolean; isDefault?: boolean; supportedReasoningEfforts?: unknown };
  return newestInEachFamily(
    (Array.isArray(rows) ? (rows as Row[]) : [])
      .filter((row) => row && !row.hidden && (row.model ?? row.id))
      .map((row): RuntimeModel => ({
        id: String(row.model ?? row.id),
        label: row.displayName || String(row.model ?? row.id),
        ...levelsOf(Array.isArray(row.supportedReasoningEfforts) ? row.supportedReasoningEfforts.map((item: { reasoningEffort?: unknown } | null) => item?.reasoningEffort) : undefined),
        ...(row.isDefault ? { recommended: true } : {}),
      })),
  );
}

/** A model's thinking levels as its program lists them. */
function levelsOf(listed: unknown): { levels?: string[] } {
  const levels = inOrder((Array.isArray(listed) ? listed : []).filter((level): level is string => typeof level === "string" && /^[a-z]{1,16}$/.test(level)));
  return levels.length ? { levels } : {};
}

/** Named by the CLI's own aliases until it says which version each stands for. */
export const CLAUDE_MODELS: RuntimeModel[] = [
  { id: "fable", label: "Fable" },
  { id: "opus", label: "Opus" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
];

/**
 * The newest model of each family Claude Code lists ("Opus 5.5"), chosen by its
 * alias while that stands for the newest, so the choice follows the CLI's updates.
 */
export function newestClaudeModels(rows: unknown): RuntimeModel[] {
  const listed = Array.isArray(rows) ? (rows as Array<{ value?: unknown; displayName?: unknown; resolvedModel?: unknown; supportedEffortLevels?: unknown }>) : [];
  const families = new Map<string, { model: RuntimeModel; version: number[] }>();
  const suggested = listed.find((row) => row?.value === "default")?.resolvedModel;
  for (const row of listed) {
    const [, family, number] = /^([A-Za-z]+) (\d+(?:\.\d+)*)$/.exec(String(row?.displayName ?? "")) ?? [];
    if (!family || !number || typeof row.value !== "string") continue;
    const version = number.split(".").map(Number);
    const kept = families.get(family.toLowerCase());
    const ahead = kept ? version[0]! - kept.version[0]! || (version[1] ?? 0) - (kept.version[1] ?? 0) : 1;
    if (ahead > 0 || (ahead === 0 && row.value === family.toLowerCase()))
      families.set(family.toLowerCase(), {
        model: { id: row.value, label: `${family} ${number}`, ...levelsOf(row.supportedEffortLevels), ...(suggested && row.resolvedModel === suggested ? { recommended: true } : {}) },
        version,
      });
  }
  const known = CLAUDE_MODELS.map((model) => model.id);
  const place = (family: string) => (known.includes(family) ? known.indexOf(family) : known.length);
  return [...families]
    .sort(([left], [right]) => place(left) - place(right))
    .map(([, { model }]) => model);
}

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const STATES = { ready: "ready", "signed-out": "signed-out", "not-installed": "not-installed" } as const;
const GOING = ["current", "behind", "waiting", "updating", "failed"] as const;

function updateOf(said: unknown): ProgramUpdate | undefined {
  const { is, version, newest, came, why, can } = row(said);
  const going = GOING.find((each) => each === is);
  if (!going) return undefined;
  return { is: going, can: can === true, ...(text(version) ? { version: text(version) } : {}), ...(text(newest) ? { newest: text(newest) } : {}), ...(text(came) ? { came: text(came) } : {}), ...(text(why) ? { why: text(why)!.slice(0, 400) } : {}) };
}

/** One program, as Spectra for desktop keeps what it last said. */
export function readProgram(said: unknown): { provider: "codex" | "claude"; status: RuntimeProviderStatus } | null {
  const { provider, is, account, models, limits, limitsAt, update } = row(said);
  if (provider !== "codex" && provider !== "claude") return null;
  const state = STATES[is as keyof typeof STATES] ?? "error";
  const standing = updateOf(update);
  const known = { ...(standing?.version ? { version: standing.version } : {}), ...(standing ? { update: standing } : {}) };
  if (state !== "ready") return { provider, status: { state, models: [], ...known } };
  const { type, planType, subscriptionType, apiKeySource, apiProvider } = row(account);
  // Claude Code says "Claude Max" where it says who is signed in, and "max" where it says what is left.
  const plan = provider === "codex" ? text(planType) : text(subscriptionType)?.toLowerCase().replace(/^claude /, "");
  const apiKey = provider === "codex" ? type === "apiKey" : !plan && ((text(apiKeySource) ?? "none") !== "none" || (text(apiProvider) ?? "firstParty") !== "firstParty");
  const listed = provider === "codex" ? newestCodexModels(models) : newestClaudeModels(models);
  const usage = Object.keys(row(limits)).length ? (provider === "codex" ? codexUsage : claudeUsage)(limits) : undefined;
  return {
    provider,
    status: {
      state,
      ...(apiKey ? { apiKey } : {}),
      ...(plan ? { plan } : {}),
      ...known,
      models: listed.length || provider === "codex" ? listed : CLAUDE_MODELS,
      ...(usage && !apiKey ? { usage, usageAt: typeof limitsAt === "number" ? limitsAt : undefined } : {}),
    },
  };
}
