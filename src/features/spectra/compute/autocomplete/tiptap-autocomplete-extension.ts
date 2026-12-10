import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { nextSuggestionWord, requestLocalAutocomplete, type AutocompleteSurface } from "./autocomplete";

type GhostState = {
  text: string;
  position: number;
  suppressUntil: number;
  /** The paragraph where a suggestion was waved away: none is offered there again. */
  dismissedIn: number | null;
};

/** A suggestion that takes longer than this to work out is dropped: by then the person has moved on. */
export const AUTOCOMPLETE_ANSWER_MS = 100;
/** Typing faster than this between keys is someone who knows what they are writing. */
const FAST_KEY_MS = 140;

/** Code is not prose: no word is offered in it. */
const QUIET_PARENTS = new Set(["codeBlock"]);

export function quietAt(state: EditorState) {
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return true;
  if ($from.marks().some((mark) => mark.type.name === "code")) return true;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if (QUIET_PARENTS.has($from.node(depth).type.name)) return true;
  }
  return false;
}

/** True when the last few keys came quickly: the person is not waiting for help. */
export function typingFast(times: readonly number[]) {
  if (times.length < 4) return false;
  const recent = times.slice(-4);
  let total = 0;
  for (let index = 1; index < recent.length; index += 1) total += recent[index]! - recent[index - 1]!;
  return total / (recent.length - 1) < FAST_KEY_MS;
}

const pluginKey = new PluginKey<GhostState>("spectraLocalAutocomplete");

function remoteOrAiTransaction(transaction: Transaction) {
  return Boolean(
    transaction.getMeta(ySyncPluginKey) ||
      transaction.getMeta("spectra:ai-origin") ||
      transaction.getMeta("spectra:remote-origin"),
  );
}

export const SpectraTiptapAutocomplete = Extension.create<{
  enabled: boolean;
  delayMs: number;
  /** What is being written: a document, a slide's text box. */
  surface: AutocompleteSurface;
}>({
  name: "spectraLocalAutocomplete",
  addOptions() {
    return { enabled: true, delayMs: 420, surface: "document" };
  },
  addProseMirrorPlugins() {
    if (!this.options.enabled) return [];
    const { delayMs, surface } = this.options;
    return [
      new Plugin<GhostState>({
        key: pluginKey,
        state: {
          init: () => ({ text: "", position: 0, suppressUntil: 0, dismissedIn: null }),
          apply(transaction, previous) {
            const meta = transaction.getMeta(pluginKey) as
              | { type: "offer"; text: string; position: number }
              | { type: "clear" }
              | { type: "dismiss"; paragraph: number }
              | undefined;
            if (meta?.type === "offer") {
              return {
                text: meta.text,
                position: meta.position,
                suppressUntil: previous.suppressUntil,
                dismissedIn: previous.dismissedIn,
              };
            }
            if (meta?.type === "clear") return { ...previous, text: "" };
            if (meta?.type === "dismiss") return { ...previous, text: "", dismissedIn: meta.paragraph };
            if (transaction.docChanged || transaction.selectionSet) {
              const paragraph = transaction.selection.$from.start();
              return {
                ...previous,
                dismissedIn:
                  previous.dismissedIn === null ? null : transaction.mapping.map(previous.dismissedIn) === paragraph ? paragraph : null,
                text: "",
                position: transaction.selection.to,
                suppressUntil: remoteOrAiTransaction(transaction)
                  ? Date.now() + 700
                  : previous.suppressUntil,
              };
            }
            return previous;
          },
        },
        props: {
          decorations(state) {
            const ghost = pluginKey.getState(state);
            if (!ghost?.text || ghost.position !== state.selection.to) {
              return DecorationSet.empty;
            }
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                ghost.position,
                () => {
                  const span = document.createElement("span");
                  span.className = "spectra-autocomplete-ghost";
                  span.setAttribute("aria-hidden", "true");
                  span.textContent = ghost.text;
                  return span;
                },
                { side: 1, key: `spectra-ghost:${ghost.position}:${ghost.text}` },
              ),
            ]);
          },
          handleKeyDown(view, event) {
            const ghost = pluginKey.getState(view.state);
            if (!ghost?.text) return false;
            if (event.key === "Escape") {
              view.dispatch(view.state.tr.setMeta(pluginKey, { type: "dismiss", paragraph: view.state.selection.$from.start() }));
              return true;
            }
            const accepted =
              event.key === "Tab"
                ? ghost.text
                : event.key === "ArrowRight" && view.state.selection.empty
                  ? nextSuggestionWord(ghost.text)
                  : "";
            if (!accepted) return false;
            const transaction = view.state.tr
              .insertText(accepted, view.state.selection.from, view.state.selection.to)
              .setMeta("spectra:autocomplete-accepted", true)
              .setMeta(pluginKey, { type: "clear" });
            view.dispatch(transaction);
            return true;
          },
        },
        view(view) {
          let timer: ReturnType<typeof setTimeout> | null = null;
          let request: ReturnType<typeof requestLocalAutocomplete> | null = null;
          let composing = false;
          let version = 0;
          const keys: number[] = [];
          let lastDoc = view.state.doc;
          const clearPending = () => {
            if (timer) clearTimeout(timer);
            timer = null;
            request?.cancel();
            request = null;
          };
          const schedule = () => {
            clearPending();
            if (view.state.doc !== lastDoc) {
              lastDoc = view.state.doc;
              keys.push(Date.now());
              if (keys.length > 8) keys.shift();
            }
            const ghost = pluginKey.getState(view.state);
            if (
              composing ||
              quietAt(view.state) ||
              (ghost?.dismissedIn !== null && ghost?.dismissedIn === view.state.selection.$from.start()) ||
              !view.state.selection.empty ||
              !view.state.selection.$from.parent.isTextblock ||
              Date.now() < (ghost?.suppressUntil ?? 0)
            ) {
              return;
            }
            const position = view.state.selection.to;
            const from = Math.max(0, position - 320);
            const before = view.state.doc.textBetween(from, position, "\n", " ");
            const after = view.state.doc.textBetween(position, view.state.selection.$from.end(), "\n", " ");
            if (before.trim().length < 3) return;
            const requestVersion = ++version;
            timer = setTimeout(() => {
              const asked = performance.now();
              const { doc } = view.state;
              request = requestLocalAutocomplete({
                value: before + after,
                cursor: before.length,
                surface,
                // The writing's own words, from a stretch around the caret in a long one.
                document: doc.textBetween(Math.max(0, position - 20_000), Math.min(doc.content.size, position + 20_000), "\n", " "),
              });
              void request.result
                .then((suggestion) => {
                  if (
                    requestVersion !== version ||
                    !suggestion ||
                    performance.now() - asked > AUTOCOMPLETE_ANSWER_MS ||
                    view.state.selection.to !== position
                  ) {
                    return;
                  }
                  view.dispatch(
                    view.state.tr.setMeta(pluginKey, {
                      type: "offer",
                      text: suggestion.text,
                      position,
                    }),
                  );
                })
                .catch(() => {});
              // After a quick burst the pause has to be longer: a breath between words is not a wait.
            }, typingFast(keys) ? delayMs * 2.5 : delayMs);
          };
          const dom = view.dom;
          const onCompositionStart = () => {
            composing = true;
            clearPending();
            view.dispatch(view.state.tr.setMeta(pluginKey, { type: "clear" }));
          };
          const onCompositionEnd = () => {
            composing = false;
            schedule();
          };
          dom.addEventListener("compositionstart", onCompositionStart);
          dom.addEventListener("compositionend", onCompositionEnd);
          schedule();
          return {
            update: schedule,
            destroy() {
              clearPending();
              dom.removeEventListener("compositionstart", onCompositionStart);
              dom.removeEventListener("compositionend", onCompositionEnd);
            },
          };
        },
      }),
    ];
  },
});
