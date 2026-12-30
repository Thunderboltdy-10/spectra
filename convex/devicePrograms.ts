import { v, type Infer } from "convex/values";

/*
 * The Codex and Claude Code of a computer, as its Spectra for desktop says
 * (bridge:reportHealth): the version, the newest there is, and how an update
 * goes. A page open anywhere hears a change through `identity:session` and
 * then asks the computer itself for the models and what is left.
 */

export const vDeviceProgram = v.object({
  key: v.union(v.literal("codex"), v.literal("claude")),
  is: v.string(),
  version: v.optional(v.string()),
  newest: v.optional(v.string()),
});
export type DeviceProgram = Infer<typeof vDeviceProgram>;

/** As a computer sends it: a version it doesn't know is null there. */
export const vReportedProgram = v.object({
  key: vDeviceProgram.fields.key,
  is: v.string(),
  version: v.optional(v.union(v.string(), v.null())),
  newest: v.optional(v.union(v.string(), v.null())),
});

const short = (value: string | null | undefined) => (value && value.length <= 60 ? value : undefined);

export const readPrograms = (reported: Array<Infer<typeof vReportedProgram>>): DeviceProgram[] =>
  reported.slice(0, 2).map(({ key, is, version, newest }) => ({
    key,
    is: /^[a-z-]{1,20}$/.test(is) ? is : "current",
    ...(short(version) ? { version: short(version) } : {}),
    ...(short(newest) ? { newest: short(newest) } : {}),
  }));

/** One short text that is another one whenever something about them is. */
export const programsMark = (programs: DeviceProgram[] | undefined) =>
  programs?.length ? programs.map(({ key, is, version, newest }) => [key, is, version, newest].join(" ")).join("|") : undefined;
