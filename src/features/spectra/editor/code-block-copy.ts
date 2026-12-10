import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

/*
 * A copy button on the code block under the pointer, at its top right, as in
 * any chat. A block taller than the screen keeps the button in view while it
 * is read, so copying never means scrolling back to the top first.
 *
 * One button for the whole document, drawn over it (position: fixed) rather
 * than inside the block, so nothing is added to what is written and the
 * schema stays the server's.
 */

const COPY_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const DONE_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

const SIZE = 28;
const INSET = 6;

/** Where the button sits for a block: its top right, held inside the visible part of the block. */
export function copyButtonPlace(block: { top: number; right: number; bottom: number }, viewTop: number, viewBottom: number) {
  const visibleTop = Math.max(block.top, viewTop);
  const visibleBottom = Math.min(block.bottom, viewBottom);
  if (visibleBottom - visibleTop < SIZE + INSET * 2) return null;
  const top = Math.min(visibleTop + INSET, block.bottom - SIZE - INSET);
  return { top, left: block.right - SIZE - INSET };
}

class CopyView {
  private button: HTMLButtonElement;
  private block: HTMLElement | null = null;
  private resetTimer = 0;

  constructor(private view: EditorView) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "doc-code-copy";
    button.setAttribute("aria-label", "Copy code");
    button.title = "Copy code";
    button.innerHTML = COPY_ICON;
    button.hidden = true;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", this.copy);
    document.body.appendChild(button);
    this.button = button;
    view.dom.addEventListener("pointermove", this.track);
    view.dom.addEventListener("pointerleave", this.leave);
    button.addEventListener("pointerleave", this.leave);
    window.addEventListener("scroll", this.place, true);
    window.addEventListener("resize", this.place);
  }

  private track = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target.closest("pre") : null;
    const block = target instanceof HTMLElement && this.view.dom.contains(target) ? target : null;
    if (block === this.block) return;
    this.block = block;
    this.place();
  };

  private leave = (event: PointerEvent) => {
    const next = event.relatedTarget;
    if (next instanceof Node && (this.button.contains(next) || (this.block?.contains(next) ?? false))) return;
    this.block = null;
    this.place();
  };

  private place = () => {
    const block = this.block;
    if (!block || !block.isConnected) {
      this.button.hidden = true;
      return;
    }
    const rect = block.getBoundingClientRect();
    const scroller = this.view.dom.closest<HTMLElement>("[data-document-scroll], .overflow-y-auto, .overflow-auto");
    const frame = scroller?.getBoundingClientRect();
    const at = copyButtonPlace(rect, Math.max(frame?.top ?? 0, 0), Math.min(frame?.bottom ?? window.innerHeight, window.innerHeight));
    if (!at) {
      this.button.hidden = true;
      return;
    }
    this.button.hidden = false;
    this.button.style.top = `${at.top}px`;
    this.button.style.left = `${at.left}px`;
  };

  private copy = async () => {
    const text = this.block?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    this.button.innerHTML = DONE_ICON;
    this.button.setAttribute("aria-label", "Copied");
    window.clearTimeout(this.resetTimer);
    this.resetTimer = window.setTimeout(() => {
      this.button.innerHTML = COPY_ICON;
      this.button.setAttribute("aria-label", "Copy code");
    }, 1600);
  };

  update() {
    if (this.block && !this.block.isConnected) this.block = null;
    this.place();
  }

  destroy() {
    window.clearTimeout(this.resetTimer);
    this.view.dom.removeEventListener("pointermove", this.track);
    this.view.dom.removeEventListener("pointerleave", this.leave);
    window.removeEventListener("scroll", this.place, true);
    window.removeEventListener("resize", this.place);
    this.button.remove();
  }
}

export const CodeBlockCopy = Extension.create({
  name: "codeBlockCopy",
  addProseMirrorPlugins() {
    return [new Plugin({ key: new PluginKey("codeBlockCopy"), view: (view) => new CopyView(view) })];
  },
});
