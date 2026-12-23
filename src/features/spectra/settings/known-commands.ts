import type { PreferenceMergeOptions } from "./schema";

/*
 * Saved workbar choices for commands that no longer exist are dropped as
 * preferences are read. The list of commands is long and only the workbar and
 * Settings need it, so they hand it over when they load; until then a choice
 * for an unknown command is kept, and nothing draws it.
 */

export const MERGE_OPTIONS: PreferenceMergeOptions = {};

export function learnCommandIds(ids: ReadonlySet<string>) {
  MERGE_OPTIONS.knownCommandIds = ids;
}
