"use client";

import { useEffect, useRef, type RefObject } from "react";
import { describeFailure } from "@/components/ui/truthful-state";
import { toast } from "@/components/ui/toast";
import { expectLanding } from "../anchors/open-anchor";
import type { ArtifactTypeKey } from "../artifacts/types";
import type { CompatibilityProfile } from "../commands/types";
import { getSpectraArtifact, type SpectraArtifact } from "../data/api";
import { spectraBus } from "../events";
import { parseSpectraWorkUrl } from "../references";
import { embedRegion } from "../references/embed-region";
import { giveBackEmbeds, onPendingEmbeds, takePendingEmbeds } from "./pending-embeds";
import { TEXT_HOLDS_EMBEDS } from "../../../../shared/text-embeds";
import { HOLDS_EMBEDS, useAddReference } from "./use-add-reference";

/** An editor still opening takes an embed a moment later. */
const READY_WITHIN = 20_000;
const TRY_EVERY = 400;

const NOT_READY = /not ready/i;

/** Whether a word can begin at the caret: after nothing or a space, and not in code. */
export function atWordStart(selection: Selection) {
  const { anchorNode: node, anchorOffset: offset } = selection;
  const element = node instanceof Element ? node : node?.parentElement;
  if (!node || element?.closest("pre, code")) return false;
  const before = node.nodeType === Node.TEXT_NODE ? (node.textContent ?? "").slice(0, offset) : node.childNodes[offset - 1]?.textContent ?? "";
  return !before || /\s$/.test(before);
}

/** Where the caret is on screen; an empty line has no box of its own, so its block says. */
function caretBox(selection: Selection) {
  const box = selection.getRangeAt(0).getBoundingClientRect();
  if (box.left || box.top) return box;
  const node = selection.anchorNode;
  return (node instanceof Element ? node : node?.parentElement)?.getBoundingClientRect() ?? box;
}

/**
 * A field on this page that an artifact can be found from with "@" or a pasted
 * link: a document's own page, words that hold embeds (a question, a card, a
 * task), or words that have them beside them (a slide's, a note's).
 */
function fieldFor(target: Element | null) {
  const field = target?.closest<HTMLElement>("[contenteditable='true']");
  // An artifact embedded in the page is its own: its fields are not this page's.
  return field && (field.dataset.workId || field.dataset.takesEmbeds) ? field : null;
}

/** Back to where the caret was: the browser alone would put it at the start of the words. */
export function focusAgain(field: HTMLElement) {
  const view = (field as HTMLElement & { editor?: { view?: { focus: () => void } } }).editor?.view;
  if (view) view.focus();
  else field.focus();
}

/** Beside a board's note it stands next to it, not over its words. On a slide it goes where there is room. */
function besideOf(field: HTMLElement) {
  if (field.dataset.takesEmbeds !== "beside") return undefined;
  const note = field.closest<HTMLElement>(".whiteboard-node")?.getBoundingClientRect();
  return note ? { x: note.right + 24, y: note.top } : undefined;
}

/**
 * The ways an artifact comes into this page from outside its own menus: "@", a
 * pasted link to it, and one sent here from its own menu while this page may still be opening.
 */
export function useEmbedsIntoPage({ artifact, workType, compatibilityProfile, readOnly, artifacts, surface }: {
  artifact: SpectraArtifact;
  workType?: ArtifactTypeKey;
  compatibilityProfile?: CompatibilityProfile;
  readOnly: boolean;
  artifacts: SpectraArtifact[];
  surface: RefObject<HTMLElement | null>;
}) {
  const hostId = artifact._id;
  const changeable = !readOnly && compatibilityProfile !== "strict-native";
  const holds = Boolean(workType && HOLDS_EMBEDS.has(workType)) && changeable;
  const finds = holds || (Boolean(workType && TEXT_HOLDS_EMBEDS.has(workType)) && changeable);
  const add = useAddReference({ containerId: hostId, containerWorkType: workType, compatibilityProfile });
  const latest = useRef({ add, artifacts });
  latest.current = { add, artifacts };

  useEffect(() => {
    if (!holds) return;
    let live = true;
    const wait = () => new Promise((done) => window.setTimeout(done, TRY_EVERY));
    async function take(forHost: string) {
      if (forHost !== hostId) return;
      const taken = takePendingEmbeds(hostId);
      for (const [index, pending] of taken.entries()) {
        if (!live) return giveBackEmbeds(hostId, taken.slice(index));
        try {
          const source = latest.current.artifacts.find((candidate) => candidate._id === pending.artifactId) ?? (await getSpectraArtifact(pending.artifactId)).artifact;
          if (!source) throw new Error("That artifact couldn't be opened.");
          const until = Date.now() + READY_WITHIN;
          for (;;) {
            try {
              const embedId = await latest.current.add(source, { shown: pending.shown, at: "end" });
              if (live) expectLanding(hostId, embedRegion(embedId));
              break;
            } catch (error) {
              if (!(error instanceof Error && NOT_READY.test(error.message))) throw error;
              if (!live) return giveBackEmbeds(hostId, taken.slice(index));
              if (Date.now() > until) throw error;
              await wait();
            }
          }
        } catch (error) {
          if (live) toast.error(describeFailure(error, { fallback: "It could not be put in this artifact." }).message);
        }
      }
    }
    void take(hostId);
    const stop = onPendingEmbeds((forHost) => void take(forHost));
    return () => { live = false; stop(); };
  }, [holds, hostId]);

  useEffect(() => {
    const element = surface.current;
    if (!element || !finds) return;
    // Read on the way down, before the page's own editor makes text of it.
    const paste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text/plain") ?? "";
      const link = parseSpectraWorkUrl(text);
      const target = event.target instanceof Element ? event.target : null;
      if (!link || link.workId === hostId || target?.closest("input, textarea, [role='dialog'], .studio-pane")) return;
      const field = fieldFor(target);
      // Only words an embed can stand among or beside take it; a link in a caption stays a link.
      if (!field && (!holds || target?.closest("[contenteditable='true']"))) return;
      event.preventDefault();
      event.stopPropagation();
      const selection = window.getSelection();
      const caret = field && selection?.rangeCount ? caretBox(selection) : undefined;
      const box = element.getBoundingClientRect();
      const at = caret && (caret.left || caret.top) ? { x: caret.left, y: caret.bottom } : { x: box.left + box.width / 2 - 200, y: box.top + box.height / 4 };
      void spectraBus.command("reference.add", {
        hostWorkId: hostId,
        at,
        artifactId: link.workId,
        ...(field ? { place: besideOf(field) } : {}),
        // Not wanted as the artifact itself: it is the link that was pasted.
        ...(field ? { onDismiss: () => { focusAgain(field); document.execCommand("insertText", false, text.trim()); } } : {}),
      });
    };
    // "@" where a word can begin finds an artifact, and stays an "@" when none is chosen.
    const typed = (event: InputEvent) => {
      if (event.data !== "@" || event.inputType !== "insertText" || !event.cancelable) return;
      const target = event.target instanceof Element ? event.target : null;
      const field = fieldFor(target);
      const selection = window.getSelection();
      if (!field || !selection?.isCollapsed || !atWordStart(selection)) return;
      event.preventDefault();
      event.stopPropagation();
      const caret = caretBox(selection);
      void spectraBus.command("reference.add", {
        hostWorkId: hostId,
        at: { x: caret.left, y: caret.bottom },
        place: besideOf(field),
        onDismiss: (words) => {
          focusAgain(field);
          if (words !== null) document.execCommand("insertText", false, `@${words}`);
        },
      });
    };
    element.addEventListener("paste", paste, true);
    element.addEventListener("beforeinput", typed, true);
    return () => {
      element.removeEventListener("paste", paste, true);
      element.removeEventListener("beforeinput", typed, true);
    };
  }, [finds, holds, hostId, surface]);
}
