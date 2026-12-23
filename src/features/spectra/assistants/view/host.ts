import { App, applyHostFonts, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";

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

/** Back into the conversation. */
export async function leavePanel() {
  if (roomNow().mode === "fullscreen") await app.requestDisplayMode({ mode: "inline" }).catch(() => null);
}

/** A page of Spectra, in the person's browser. */
export function openInSpectra(path: string) {
  if (path.startsWith("/") && !path.startsWith("//") && SPECTRA_ADDRESS) void app.openLink({ url: `${SPECTRA_ADDRESS}${path}` }).catch(() => undefined);
}

/** Whether the assistant can be told what is open here. */
export const assistantSees = () => Boolean(app.getHostCapabilities()?.updateModelContext);

/** What the person has open, for the assistant's next answer and not shown in the chat. Never the text itself. */
export function tellAssistant(open: { kind: "page" | "artifact" | "thread"; ref: string; title: string } | { kind: "set"; work?: { id: string; title: string } | null; artifacts: readonly { id: string; label: string }[] }) {
  if (!assistantSees()) return;
  const what =
    open.kind === "set"
      ? [
          open.work ? `their work "${open.work.title}" (workUnitId ${open.work.id}) open in Spectra beside this chat.` : "",
          open.artifacts.length ? `${open.work ? "In it they see" : "these open side by side in Spectra beside this chat:"} ${open.artifacts.map(({ id, label }) => `"${label}" (artifactId ${id})`).join(", ")}. Read one with read_artifact before changing it.` : "",
        ].filter(Boolean).join(" ")
      : open.kind === "artifact"
      ? `"${open.title}" (artifactId ${open.ref}) open in Spectra beside this chat. Read it with read_artifact before changing it.`
      : open.kind === "thread"
        ? `their Spectra chat "${open.title}" open beside this chat.`
        : `Spectra's ${open.title} page open beside this chat.`;
  void app.updateModelContext({ content: [{ type: "text", text: `The user has ${what}`, annotations: { audience: ["assistant"] } }] }).catch(() => undefined);
}

/** Something only the assistant needs to know, for its next answer. */
export async function tellQuietly(text: string) {
  if (assistantSees()) await app.updateModelContext({ content: [{ type: "text", text, annotations: { audience: ["assistant"] } }] }).catch(() => undefined);
}

/** Something the person asked for with a press, said in the chat as them. */
export const sayInChat = (text: string) => app.sendMessage({ role: "user", content: [{ type: "text", text }] }).catch(() => undefined);

/** What the person decided on a card, handed to the chat so the assistant goes on from it. What it led to is only for the assistant. */
export async function answerChat(line: string, result: string) {
  const can = app.getHostCapabilities();
  await tellQuietly(result);
  await app.sendMessage({ role: "user", content: [{ type: "text", text: can?.updateModelContext ? line : `${line}\n\n${result}` }] }).catch(() => undefined);
}

/** One of Spectra's own tools, asked by the page and not by the assistant. */
export async function callTool<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const result = await app.callServerTool({ name, arguments: args });
  const said = result.content?.find((part) => part.type === "text");
  if (result.isError || !result.structuredContent) throw new Error(said?.type === "text" ? said.text : "Spectra couldn't do that just now.");
  return result.structuredContent as T;
}

/*
 * Spectra wears what the host says it looks like, by the names both hosts and
 * the MCP Apps standard give. Only the colour of Claude's page is written here,
 * since it doesn't name it. What a host leaves out stays Spectra's own.
 */
const WORN: Record<string, readonly string[]> = {
  "--color-background-primary": ["--bg-primary", "--bg-elevated", "--card-paper", "--wave-paper"],
  "--color-background-secondary": ["--bg-secondary", "--bg-hover", "--bg-sidebar", "--bg-desk", "--bg-code", "--card-paper-quiet", "--sheet-column-header", "--sheet-row-header"],
  "--color-background-tertiary": ["--bg-tertiary", "--bg-desk-hover"],
  "--color-text-primary": ["--text-primary"],
  "--color-text-secondary": ["--text-secondary"],
  "--color-text-tertiary": ["--text-tertiary", "--text-placeholder"],
  "--color-border-primary": ["--border-strong"],
  "--color-border-secondary": ["--border-default"],
  "--color-border-tertiary": ["--border-subtle"],
  "--font-sans": ["--font-sans"],
  "--font-mono": ["--font-mono"],
};

/** The colour of a host's own page, where none of its names is that. Claude's are for what is raised on its page or sunk in it. */
const PAGE: Record<string, string> = { Claude: "light-dark(#ffffff, #191919)" };

export function wearHost() {
  const styles = app.getHostContext()?.styles;
  const theirs = (styles?.variables ?? {}) as Record<string, string | undefined>;
  const { style } = document.documentElement;
  const beside = roomNow().mode === "fullscreen";
  for (const name of Object.values(WORN).flat()) style.removeProperty(name);
  const ground = beside ? (PAGE[app.getHostVersion()?.name ?? ""] ?? theirs["--color-background-primary"]) : undefined;
  // Beside the chat Spectra lies on the chat's own background, all of it one tone (view.css has the rest).
  document.documentElement.toggleAttribute("data-ground", Boolean(ground));
  if (ground) style.setProperty("--ground", ground);
  if (!beside) for (const [name, ours] of Object.entries(WORN)) for (const own of ours) if (theirs[name]) style.setProperty(own, theirs[name]);
  if (styles?.css?.fonts) applyHostFonts(styles.css.fonts);
}

type Kept = { at?: string };
/** The page that was open, so the view comes back to it. Only an address, and what it shows is checked again. */
export function keepPlace(kept: Kept) {
  if ((app.getHostCapabilities() as Record<string, unknown> | undefined)?.viewState) void app.setViewState(kept).catch(() => undefined);
}
export const keptPlace = () => ((app.getHostContext() as Record<string, unknown> | undefined)?.viewState ?? null) as Kept | null;
