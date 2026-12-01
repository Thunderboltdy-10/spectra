import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { Node as PmNode, ResolvedPos } from "@tiptap/pm/model";
import { isYjsOriginDocumentTransaction } from "./collaboration-change";

/*
 * Only the answer boxes can be edited (11-sharing.md): in a member's copy of
 * an assignment set that way, local edits land only inside answer callouts.
 * Edits arriving from the room (the leader's own, or a sync) pass untouched.
 */

const inAnswer = ($pos: ResolvedPos) => {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth);
    if (node.type.name === "callout" && node.attrs.type === "answer") return $pos.before(depth);
  }
  return null;
};

/** Every step of the transaction changes text inside one answer box, and nothing else. */
export function staysInAnswers(transaction: Pick<Transaction, "steps" | "docs">) {
  return transaction.steps.every((step, index) => {
    const doc: PmNode = transaction.docs[index]!;
    let inside = true;
    step.getMap().forEach((oldStart, oldEnd) => {
      if (!inside) return;
      const start = inAnswer(doc.resolve(oldStart));
      const end = inAnswer(doc.resolve(oldEnd));
      if (start === null || start !== end) inside = false;
    });
    return inside;
  });
}

export const AnswerLock = Extension.create<{ locked: () => boolean }>({
  name: "spectraAnswerLock",
  addOptions() {
    return { locked: () => false };
  },
  addProseMirrorPlugins() {
    const locked = this.options.locked;
    return [
      new Plugin({
        key: new PluginKey("spectraAnswerLock"),
        filterTransaction: (transaction) => {
          if (!transaction.docChanged || !locked()) return true;
          if (isYjsOriginDocumentTransaction(transaction)) return true;
          // Housekeeping the editor does on its own (block ids, a trailing line) is not the person writing.
          if (transaction.getMeta("addToHistory") === false) return true;
          return staysInAnswers(transaction);
        },
      }),
    ];
  },
});
