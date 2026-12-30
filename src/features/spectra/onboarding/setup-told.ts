/*
 * What was pasted from another AI during Setup, for the look through
 * everything at its end. It stays in this tab, and goes when Setup does.
 */

const TOLD = "spectra.setup.told.v1";
const LOOKED = "spectra.setup.looked.v1";
const TOLD_CHARS = 40_000;

export const keepTold = (body: string) => window.sessionStorage.setItem(TOLD, body.slice(0, TOLD_CHARS));
export const setupTold = () => window.sessionStorage.getItem(TOLD) ?? "";
/** What the look has been through in this tab: a reload doesn't go through the same again. */
export const setupLooked = () => window.sessionStorage.getItem(LOOKED);
export const keepLooked = (what: string) => window.sessionStorage.setItem(LOOKED, what);
export const forgetTold = () => [TOLD, LOOKED].forEach((key) => window.sessionStorage.removeItem(key));
