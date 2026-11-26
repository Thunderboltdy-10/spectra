import { Extension } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { cycleCase } from "./text-case";

const FIRST_LINE = 36;

/** The textblocks a selection reaches into; a caret has one. */
function selectedBlocks(state: EditorState) {
  const blocks: number[] = [];
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node, position) => {
    if (node.isTextblock) blocks.push(position);
  });
  return blocks;
}

/**
 * Tab as Word has it: deeper in a list, the next cell in a table (both their
 * own extensions'), an indent at the start of a paragraph or over several, and
 * a tab anywhere else. Shift takes each back. Last in line, so menus and
 * suggestions that use Tab have it first. Escape lets the next Tab leave the page.
 */
export const DocumentTab = Extension.create<Record<string, never>, { leaving: boolean }>({
  name: "spectraDocumentTab",
  priority: 10,
  addStorage() {
    return { leaving: false };
  },
  addKeyboardShortcuts() {
    const listItem = () => (this.editor.isActive("taskItem") ? "taskItem" : this.editor.isActive("listItem") ? "listItem" : null);
    const passes = () => {
      const leaving = this.storage.leaving;
      this.storage.leaving = false;
      return leaving;
    };
    return {
      Escape: () => {
        this.storage.leaving = true;
        return false;
      },
      "Shift-F3": () => cycleCase(this.editor),
      Tab: () => {
        if (passes()) return false;
        const { editor } = this;
        const item = listItem();
        // The first item of a list has nothing to go under: it stays, and so does the caret.
        if (item) {
          editor.commands.sinkListItem(item);
          return true;
        }
        const { selection } = editor.state;
        const { $from, empty } = selection;
        if (editor.isActive("codeBlock")) return editor.commands.insertContent({ type: "text", text: "\t" });
        if (!empty && selectedBlocks(editor.state).length > 1) return editor.commands.shiftParagraphIndent(1) || true;
        if (!(selection instanceof TextSelection)) return false;
        const block = $from.parent;
        if (empty && $from.parentOffset === 0 && block.content.size > 0 && block.type.name === "paragraph") {
          if (!block.attrs.firstLineIndent) return editor.commands.setParagraphFirstLine(FIRST_LINE);
          return editor.commands.shiftParagraphIndent(1) || true;
        }
        return editor.commands.command(({ tr, dispatch }) => {
          if (dispatch) dispatch(tr.insertText("\t").scrollIntoView());
          return true;
        });
      },
      "Shift-Tab": () => {
        if (passes()) return false;
        const { editor } = this;
        const item = listItem();
        if (item) return editor.commands.liftListItem(item) || true;
        const { selection, doc } = editor.state;
        const { $from, empty } = selection;
        if (empty && $from.parentOffset > 0 && doc.textBetween($from.pos - 1, $from.pos, "", " ") === "\t")
          return editor.commands.deleteRange({ from: $from.pos - 1, to: $from.pos });
        if (editor.isActive("codeBlock")) return true;
        const blocks = selectedBlocks(editor.state).map((position) => doc.nodeAt(position));
        if (blocks.some((node) => Number(node?.attrs.indentLevel) > 0)) return editor.commands.shiftParagraphIndent(-1) || true;
        if (blocks.some((node) => Number(node?.attrs.firstLineIndent) > 0)) return editor.commands.setParagraphFirstLine(0) || true;
        return true;
      },
    };
  },
  onTransaction({ transaction }) {
    if (transaction.docChanged || transaction.selectionSet) this.storage.leaving = false;
  },
});
