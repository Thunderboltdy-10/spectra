import { Extension, getMarkRange } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { toast } from "@/components/ui/toast";
import { CONTENTS_ROW, placeInDocument, showPlace } from "./document-places";

/** Where a link in an editor may go: web pages and mail, nothing that runs. */
export function openableHref(href: string | null) {
  if (!href) return null;
  const value = href.trim();
  if (/^www\./i.test(value)) return `https://${value}`;
  return /^(https?:|mailto:)/i.test(value) ? value : null;
}

function open(href: string) {
  window.open(href, "_blank", "noopener,noreferrer");
}

const shortAddress = (href: string) => href.replace(/^(https?:\/\/(www\.)?|mailto:)/i, "").replace(/\/$/, "");

/** The place a clicked link leads to, and what can be done with it, just under its words. */
class LinkChip {
  private element: HTMLDivElement | null = null;
  private anchor: HTMLElement | null = null;

  constructor(private readonly view: EditorView) {}

  /** `place` is given for a link to somewhere in this document, which is gone to and not copied. */
  show(anchor: HTMLElement, href: string, position: number, place?: { title: string; go: () => void }) {
    this.hide();
    this.anchor = anchor;
    const chip = document.createElement("div");
    chip.className = "spectra-link-chip";
    // The caret stays in the words: the chip never takes the focus from them.
    chip.addEventListener("mousedown", (event) => event.preventDefault());
    const go = document.createElement("a");
    go.href = href;
    go.target = "_blank";
    go.rel = "noopener noreferrer";
    go.textContent = place ? place.title : shortAddress(href);
    go.title = place ? `Go to ${place.title}` : `Open ${href}`;
    go.addEventListener("click", (event) => {
      event.preventDefault();
      this.hide();
      if (place) place.go();
      else open(href);
    });
    chip.append(go);
    if (!place) chip.append(this.button("Copy", () => void navigator.clipboard?.writeText(href).then(() => toast.success("Link copied."))));
    chip.append(this.button("Unlink", () => {
      const type = this.view.state.schema.marks.link;
      const at = Math.min(position, this.view.state.doc.content.size);
      const range = type ? getMarkRange(this.view.state.doc.resolve(at), type) : undefined;
      if (type && range) this.view.dispatch(this.view.state.tr.removeMark(range.from, range.to, type));
    }));
    document.body.append(chip);
    this.element = chip;
    this.place();
    window.addEventListener("scroll", this.hide, true);
    window.addEventListener("resize", this.hide);
    window.addEventListener("pointerdown", this.pressed, true);
    window.addEventListener("keydown", this.hide, true);
  }

  private button(label: string, run: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      this.hide();
      run();
    });
    return button;
  }

  private place() {
    if (!this.element || !this.anchor) return;
    const words = this.anchor.getClientRects();
    const line = words[words.length - 1] ?? this.anchor.getBoundingClientRect();
    const { width, height } = this.element.getBoundingClientRect();
    const below = line.bottom + 6 + height < window.innerHeight - 8;
    this.element.style.left = `${Math.max(8, Math.min(line.left, window.innerWidth - width - 8))}px`;
    this.element.style.top = `${below ? line.bottom + 6 : line.top - height - 6}px`;
  }

  private pressed = (event: Event) => {
    if (!(event.target instanceof Node) || !this.element?.contains(event.target)) this.hide();
  };

  hide = () => {
    if (!this.element) return;
    this.element.remove();
    this.element = null;
    this.anchor = null;
    window.removeEventListener("scroll", this.hide, true);
    window.removeEventListener("resize", this.hide);
    window.removeEventListener("pointerdown", this.pressed, true);
    window.removeEventListener("keydown", this.hide, true);
  };

  update(_view: EditorView, before: { doc: unknown }) {
    if (this.element && before.doc !== this.view.state.doc) this.hide();
  }

  destroy() {
    this.hide();
  }
}

/**
 * Links in an editor: while reading, a click opens one. While editing, a click
 * puts the caret in its words and shows where it goes, to open from there;
 * Ctrl (or ⌘) and click opens it at once. Each opens in a new tab, except one
 * to a place in the same document, which is scrolled to; a row of contents goes
 * there on a plain click.
 */
export const LinkOpener = Extension.create({
  name: "spectraLinkOpener",
  addProseMirrorPlugins() {
    let chip: LinkChip | null = null;
    // A link in a part that can't be edited is followed by the browser too, on
    // the click that comes after this press: one already seen to is not.
    let seenTo = false;
    return [
      new Plugin({
        key: new PluginKey("spectraLinkOpener"),
        view(view) {
          chip = new LinkChip(view);
          return chip;
        },
        props: {
          handleDOMEvents: {
            mousedown: () => {
              seenTo = false;
              return false;
            },
            click: (view, event) => {
              const anchor = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("a[href]");
              const inside = anchor?.getAttribute("href")?.startsWith("#");
              if (anchor && (inside || seenTo)) event.preventDefault();
              // From the keyboard there is no press before the click.
              if (anchor && inside && event.detail === 0) {
                const pos = placeInDocument(view.state.doc, anchor.getAttribute("href")!, anchor.textContent ?? "");
                if (pos !== null) showPlace(view, pos);
              }
              seenTo = false;
              return false;
            },
          },
          handleClick(view, position, event) {
            if (event.button !== 0 || event.shiftKey) return false;
            const anchor = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("a[href]");
            const inside = anchor?.getAttribute("href")?.startsWith("#") ? anchor.getAttribute("href") : null;
            if (anchor && inside) {
              const words = anchor.textContent ?? "";
              const pos = placeInDocument(view.state.doc, inside, words);
              if (pos === null) return false;
              const go = () => showPlace(view, pos);
              if (view.editable && !(event.ctrlKey || event.metaKey) && !CONTENTS_ROW.test(words)) {
                const title = view.state.doc.nodeAt(pos)?.textContent.trim() || "the place it names";
                if (view.state.selection.empty) chip?.show(anchor, inside, position, { title, go });
                return false;
              }
              event.preventDefault();
              return go();
            }
            const href = openableHref(anchor?.getAttribute("href") ?? null);
            if (!anchor || !href) return false;
            if (view.editable && !(event.ctrlKey || event.metaKey)) {
              if (view.state.selection.empty) chip?.show(anchor, href, position);
              return false;
            }
            event.preventDefault();
            seenTo = true;
            open(href);
            return true;
          },
        },
      }),
    ];
  },
});
