import type { Editor } from "@tiptap/core";

/*
 * A collaborator's hand in a real document. The studio on the page is the app's
 * own editor; these reach it the way a peer's change would arrive, as edits to
 * the document, so what changes is the editor's content, not a picture of it.
 */

type EditorElement = HTMLElement & { editor?: Editor };

export function editorIn(root: Element | null): Editor | null {
  const element = root?.querySelector<EditorElement>(".ProseMirror");
  const editor = element?.editor;
  return editor && !editor.isDestroyed ? editor : null;
}

/** Resolves with the editor once the studio inside `root` has mounted it. */
export function waitForEditor(root: () => Element | null, signal: AbortSignal) {
  return new Promise<Editor>((resolve, reject) => {
    const check = () => {
      if (signal.aborted) return reject(new DOMException("Stopped", "AbortError"));
      const editor = editorIn(root());
      if (editor) resolve(editor);
      else window.setTimeout(check, 200);
    };
    check();
  });
}
