/**
 * The Ctrl+Space overlay is its own window with its own page: a command that
 * works by telling an open page or panel what to do (the side panel, comments,
 * a setting's sheet) has nobody to tell there. The overlay hands such a
 * command to Spectra's window instead, as a page address it opens: a window
 * already showing a page runs it where it stands; one just starting runs it on
 * Home once it has loaded.
 */

export const COMMAND_HANDOFF_EVENT = "spectra-run-command";
const COMMAND_PARAM = "run-command";
const PARAMS_PARAM = "run-params";
/** Addresses stay short; a command with more to carry than this is not handed over. */
const MAX_PARAMS_CHARS = 1_500;

export type CommandHandoff = { commandId: string; params: Record<string, unknown> };

export function commandHandoffPath(commandId: string, params: Record<string, unknown> = {}): string | null {
  if (!/^[a-z][\w.-]{0,80}$/i.test(commandId)) return null;
  const json = JSON.stringify(params);
  if (json.length > MAX_PARAMS_CHARS) return null;
  const search = new URLSearchParams({ [COMMAND_PARAM]: commandId });
  if (json !== "{}") search.set(PARAMS_PARAM, json);
  return `/home?${search.toString()}`;
}

export function readCommandHandoff(search: URLSearchParams): CommandHandoff | null {
  const commandId = search.get(COMMAND_PARAM);
  if (!commandId || !/^[a-z][\w.-]{0,80}$/i.test(commandId)) return null;
  const raw = search.get(PARAMS_PARAM);
  if (!raw) return { commandId, params: {} };
  try {
    const params: unknown = JSON.parse(raw);
    if (!params || typeof params !== "object" || Array.isArray(params)) return null;
    return { commandId, params: params as Record<string, unknown> };
  } catch {
    return null;
  }
}

/** The address without the hand-off, once it has been run. */
export function withoutCommandHandoff(pathname: string, search: URLSearchParams): string {
  const rest = new URLSearchParams(search);
  rest.delete(COMMAND_PARAM);
  rest.delete(PARAMS_PARAM);
  const query = rest.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/** A path the window was asked to open: the hand-off in it, when it carries one. */
export function handoffInPath(path: string): CommandHandoff | null {
  const at = path.indexOf("?");
  return at < 0 ? null : readCommandHandoff(new URLSearchParams(path.slice(at + 1)));
}
