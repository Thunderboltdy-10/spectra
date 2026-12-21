import { App, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { ViewPayload } from "../contract";

/*
 * Everything that differs between ChatGPT, Claude and any other MCP Apps host.
 * The view asks here and never looks at which one it is in.
 */

const root = document.getElementById("root")!;
export const PUBLIC_ORIGIN = root.dataset.origin ?? "";
const SPECTRA_ADDRESS = root.dataset.spectra ?? "";

export const app = new App({ name: "Spectra", version: "0.1.0" }, { availableDisplayModes: ["inline", "fullscreen"] }, { autoResize: false });

export type Room = { theme: "light" | "dark"; mode: string; canFill: boolean; bottom: number };

/** How much of the view's foot the host's own message box covers. */
function coveredFoot(context: McpUiHostContext) {
  const rects = (context as Record<string, unknown>)["openai/occludingRects"];
  if (!Array.isArray(rects)) return 0;
  return rects.reduce((most: number, rect: { top?: number; y?: number; height?: number }) => {
    const top = rect.top ?? rect.y ?? Infinity;
    const covers = top > window.innerHeight / 2 ? window.innerHeight - top : 0;
    return Math.max(most, Math.min(covers, window.innerHeight / 2));
  }, 0);
}

export function roomNow(): Room {
  const context = app.getHostContext() ?? {};
  return {
    theme: context.theme === "dark" ? "dark" : "light",
    mode: context.displayMode ?? "inline",
    canFill: Boolean(context.availableDisplayModes?.includes("fullscreen")),
    bottom: coveredFoot(context) || (context.safeAreaInsets?.bottom ?? 0),
  };
}

/** Asks for the space beside the chat. A host may say no, and then the view stays where it is. */
export async function fillPanel() {
  const now = roomNow();
  if (now.mode === "fullscreen" || !now.canFill) return now.mode === "fullscreen";
  const answer = await app.requestDisplayMode({ mode: "fullscreen" }).catch(() => null);
  return answer?.mode === "fullscreen";
}

/** A page of Spectra, in the person's browser. */
export function openInSpectra(path: string) {
  if (path.startsWith("/") && !path.startsWith("//") && SPECTRA_ADDRESS) void app.openLink({ url: `${SPECTRA_ADDRESS}${path}` }).catch(() => undefined);
}

/** What the person has open, for the assistant's next answer. Never the text itself. */
export function tellAssistant(payload: Extract<ViewPayload, { view: "document" }>) {
  if (!app.getHostCapabilities()?.updateModelContext) return;
  void app
    .updateModelContext({
      content: [
        {
          type: "text",
          text: `The user has "${payload.document.title}" (artifactId ${payload.document.artifactId}) open in Spectra, part of "${payload.work.title}" (workUnitId ${payload.work.workUnitId}). Read it with read_artifact before changing it.`,
        },
      ],
    })
    .catch(() => undefined);
}

type Kept = { artifactId?: string };
/** Which document was open, so the view comes back to it. An id, checked again when used. */
export function keepPlace(kept: Kept) {
  if ((app.getHostCapabilities() as Record<string, unknown> | undefined)?.viewState) void app.setViewState(kept).catch(() => undefined);
}
export const keptPlace = () => ((app.getHostContext() as Record<string, unknown> | undefined)?.viewState ?? null) as Kept | null;
