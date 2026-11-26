/**
 * The port Bridge (inside Spectra for desktop) answers on, on 127.0.0.1 only.
 *
 * Spectra running on this computer talks to the development app, a program of
 * its own with its own data (bridge/bridge-core/src/edition.rs), so it can run
 * next to the installed one. Nothing has to be switched: a hosted Spectra is
 * never built in development nor with a Convex on this computer.
 */
const development =
  process.env.NODE_ENV === "development" ||
  /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(process.env.NEXT_PUBLIC_CONVEX_URL ?? "");
export const BRIDGE_PORT = development ? 47625 : 47615;
/** The folder under this person's local app data that Bridge keeps its relay token in. */
export const BRIDGE_FOLDER = development ? "Spectra Dev" : "Spectra";
export const BRIDGE_HTTP_ORIGIN = `http://127.0.0.1:${BRIDGE_PORT}`;
export const BRIDGE_WS_ORIGIN = `ws://127.0.0.1:${BRIDGE_PORT}`;
