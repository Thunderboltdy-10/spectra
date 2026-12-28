/**
 * Days without opening Spectra after which what runs for a person by itself
 * rests: school syncs, briefs, suggestions, what their connected accounts push,
 * calendar links and lesson reminders. It starts again when they come back,
 * from then on: nothing that was passed over is gone through (docs/workspace/06-data.md, rule 23).
 */
export const AWAY_AFTER_MS = 3 * 24 * 60 * 60_000;
