import { CUSTOM_WORDS, PROFILE_WORDS, profileShown, type Permissions } from "../../../../../shared/permissions";
import type { CodeMode, CodeRules } from "./protocol";

/** What a project's chat can work as, under the names of Settings, Permissions. `usual`: as the person chose there. */
export type ProjectWay = "careful" | "usual" | "full" | "plan";
export type WayChoice = { value: ProjectWay; label: string; about: string };

const CAREFUL: WayChoice = { value: "careful", label: PROFILE_WORDS.careful.label, about: "Asks before anything that could change your files" };
const PLAN: WayChoice = { value: "plan", label: "Plan only", about: "Reads and plans, changes nothing" };
const FULL: WayChoice = { value: "full", label: PROFILE_WORDS.full.label, about: "Asks nothing in this project. Your computer asks you to confirm" };

/** The choices for one project and which of them holds: always the narrower of the project's and the general one. */
export function projectWays(general: Permissions, mode: CodeMode, rules: CodeRules | null): { ways: WayChoice[]; way: WayChoice } {
  const shown = profileShown(general);
  if (general.profile === "careful") return { ways: [CAREFUL, PLAN], way: mode === "plan" ? PLAN : CAREFUL };
  // Full access in general holds here once this computer said yes to it.
  const everywhere = shown === "full" && Boolean(rules?.fullAccess);
  const usual: WayChoice =
    shown === "balanced" || shown === "full"
      ? { value: "usual", label: PROFILE_WORDS.balanced.label, about: "Works by itself, asks before deleting or anything risky" }
      : { value: "usual", label: CUSTOM_WORDS.label, about: "By your own choices in Settings" };
  const ways = [CAREFUL, ...(everywhere ? [] : [usual]), ...(rules ? [FULL] : []), PLAN];
  const way = mode === "plan" ? PLAN : mode === "ask" ? CAREFUL : rules && (everywhere || rules.neverAsk) ? FULL : usual;
  return { ways, way };
}
