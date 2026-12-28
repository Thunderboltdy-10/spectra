import Placeholder from "@tiptap/extension-placeholder";

/**
 * The words an empty line shows, on the line the caret is in. TipTap's own
 * also follows which part of the page is on screen, which it only needs when
 * every empty line is marked: that measured the whole page on each change,
 * scroll and resize, and in a long document it was the slowest part of a
 * keystroke. Here nothing is measured.
 */
export const QuietPlaceholder = Placeholder.extend({
  addProseMirrorPlugins() {
    const plugins = this.parent?.() ?? [];
    if (this.options.showOnlyCurrent && !this.options.includeChildren) for (const plugin of plugins) delete plugin.spec.view;
    return plugins;
  },
});
