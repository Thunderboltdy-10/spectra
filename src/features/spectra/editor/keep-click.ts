import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type * as Y from "yjs";
import { beforeIncoming } from "../collaboration/before-incoming";

/** ProseMirror reads the browser's selection a moment after it changes. Its observer can be asked to read it now. */
function readSelectionNow(view: EditorView) {
  if (view.isDestroyed || !view.hasFocus()) return;
  const { domObserver } = view as EditorView & { domObserver?: { forceFlush(): void; flush(): void } };
  domObserver?.forceFlush();
  domObserver?.flush();
}

/** Keeps the cursor where the person just put it when a collaborator's change arrives in the same instant. */
export const KeepClick = Extension.create<{ document: Y.Doc | null }>({
  name: "spectraKeepClick",
  addOptions: () => ({ document: null }),
  addProseMirrorPlugins() {
    const { document } = this.options;
    if (!document) return [];
    return [new Plugin({ key: new PluginKey("spectraKeepClick"), view: (view) => ({ destroy: beforeIncoming(document, () => readSelectionNow(view)) }) })];
  },
});
