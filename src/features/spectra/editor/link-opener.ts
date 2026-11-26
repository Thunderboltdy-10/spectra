import { Extension, getMarkRange } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { toast } from "@/components/ui/toast";

/** Where a link in an editor may go: web pages and mail, nothing that runs. */
function openableHref(href: string | null) {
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

  show(anchor: HTMLElement, href: string, position: number) {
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
    go.textContent = shortAddress(href);
    go.title = `Open ${href}`;
    go.addEventListener("click", (event) => {
      event.preventDefault();
      this.hide();
      open(href);
    });
    chip.append(go, this.button("Copy", () => void navigator.clipboard?.writeText(href).then(() => toast.success("Link copied."))));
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
 * Ctrl (or ⌘) and click opens it at once. Each opens in a new tab.
 */
export const LinkOpener = Extension.create({
  name: "spectraLinkOpener",
  addProseMirrorPlugins() {
    let chip: LinkChip | null = null;
    return [
      new Plugin({
        key: new PluginKey("spectraLinkOpener"),
        view(view) {
          chip = new LinkChip(view);
          return chip;
        },
        props: {
          handleClick(view, position, event) {
            if (event.button !== 0 || event.shiftKey) return false;
            const anchor = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("a[href]");
            const href = openableHref(anchor?.getAttribute("href") ?? null);
            if (!anchor || !href) return false;
            if (view.editable && !(event.ctrlKey || event.metaKey)) {
              if (view.state.selection.empty) chip?.show(anchor, href, position);
              return false;
            }
            event.preventDefault();
            open(href);
            return true;
          },
        },
      }),
    ];
  },
});
