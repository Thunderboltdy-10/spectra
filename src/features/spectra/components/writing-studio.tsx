"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { getSpectraArtifact, type SpectraArtifact } from "../data/api";
import { getFollowedAiActorId, isFollowingAi } from "../collaboration/follow-ai";
import { LocalOnlyCollaboration } from "../collaboration/local-only";
import { contentOfDraft, draftOfCall, finishWorkDraft, useWorkDraft, writesHere, type DraftContent, type WorkDraft } from "../hand/drafts";
import { handIsActing } from "../hand/acting";
import { handOf, handOut } from "../hand/hand";
import { handIsElsewhere } from "../hand/play";
import { Book, isBook, samePage, type BookPlace } from "../hand/book";
import { panning, panTo, sameView, showWhole } from "../hand/pan";
import { Pen, type PenPlace } from "../hand/pen";
import { placeIn } from "../hand/place";

/*
 * An artifact Spectra is writing for the first time. The editor on top holds
 * the words as they arrive and is written on by its pen (hand/pen.ts); the
 * saved artifact opens underneath once there is one, and takes its place when
 * the last word is down. It is the same content in the same editor, so nothing
 * moves as they change over.
 */

/** What writes a kind of artifact on screen. */
type Writer = Pick<Pen, "whole" | "leg" | "write" | "spot" | "toEnd" | "finish" | "dispose"> & { mark: () => PenPlace | BookPlace };

/** Where the pen of a draft was when its page went from the screen: it goes on from there when the page is back. */
const left = new Map<string, { mark: PenPlace | BookPlace; at: number }>();
/** Away longer than this, someone not watching finds what is there written already. */
const BACK_MS = 4_000;

/** The saved editor may take this long to be ready behind the written one: it is built a second time as its live room opens. */
const READY_MS = 20_000;
/** The editor has what it was given by now: a pen with nothing left to write is not done before that. */
const TAKEN_MS = 400;
/** A board comes back to all of it within this long. */
const SETTLES_MS = 2_500;

/** The saved artifact, for a host that still holds the blank it opened. */
function useSaved(artifact: SpectraArtifact, draft: WorkDraft | undefined): SpectraArtifact | null {
  const [saved, setSaved] = useState<SpectraArtifact | null>(null);
  const blank = artifact.aiState === "creating";
  const ready = blank && Boolean(draft?.saved);
  useEffect(() => {
    if (!ready) return;
    let over = false;
    void (async () => {
      for (let tries = 0; tries < 12 && !over; tries += 1) {
        const found = await getSpectraArtifact(artifact._id).then((result) => result.artifact, () => null);
        if (over) return;
        if (found && found.aiState !== "creating" && (!found.bodyUnread || tries > 8)) return setSaved(found);
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    })();
    return () => {
      over = true;
    };
  }, [artifact._id, ready]);
  if (!blank) return artifact;
  return saved?._id === artifact._id ? saved : draft ? null : artifact;
}

export function WritingStudio({ artifact, away, children }: { artifact: SpectraArtifact; /** Shown for the saved artifact while the computer it is kept on can't be asked. */ away?: ReactNode; children: (artifact: SpectraArtifact) => ReactNode }) {
  const draft = useWorkDraft(artifact._id);
  const saved = useSaved(artifact, draft);
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} className="relative flex h-full min-h-0 flex-1 flex-col">
      {saved ? (
        <div key="saved" className={draft ? "invisible absolute inset-0 flex flex-col" : "contents"} inert={Boolean(draft)} data-saved-under={draft ? "" : undefined}>
          {away ?? children(saved)}
        </div>
      ) : null}
      {draft ? (
        <LocalOnlyCollaboration.Provider key={draft.workId} value="written">
          <BeingWritten draft={draft} artifact={artifact} under={root}>
            {children}
          </BeingWritten>
        </LocalOnlyCollaboration.Provider>
      ) : null}
    </div>
  );
}

const watched = (runId: string) => isFollowingAi() && getFollowedAiActorId() === runId;

function BeingWritten({ draft, artifact, under, children }: { draft: WorkDraft; artifact: SpectraArtifact; under: React.RefObject<HTMLDivElement | null>; children: (artifact: SpectraArtifact) => ReactNode }) {
  const layer = useRef<HTMLDivElement>(null);
  const writer = useRef<Writer | null>(null);
  const latest = useRef(draft);
  /** They have pressed on it: it is handed over as soon as it can be. */
  const taken = useRef(false);
  const [shown, setShown] = useState<DraftContent | null>(null);
  const shownRef = useRef(shown);
  /** Where it is kept is settled as it is saved: the page being written on stays the same one. */
  const [home] = useState(() => ({ storageHome: artifact.storageHome, storageStoreId: artifact.storageStoreId, storageEpoch: artifact.storageEpoch }));
  /** What the editor has been given: until then there is nothing of it to write on. */
  const given = useRef(shown);
  useLayoutEffect(() => {
    given.current = shown;
  }, [shown]);

  useEffect(() => {
    latest.current = draft;
    let over = false;
    void contentOfDraft(draft).then((next) => {
      if (over || !next) return;
      // Another try at it starts again from its first word: what is up stays until this one has got as far.
      if (shownRef.current && !next.whole && next.size < shownRef.current.size) return;
      shownRef.current = next;
      setShown(next);
    });
    return () => {
      over = true;
    };
  }, [draft]);

  useEffect(() => writesHere(draft.runId), [draft.runId]);

  useLayoutEffect(() => {
    const scope = layer.current;
    if (!scope) return;
    const surface = () => scope.querySelector<HTMLElement>(".spectra-artifact-main");
    const { id, runId, workId, type } = latest.current;
    const before = left.get(id);
    left.delete(id);
    const hand = handOf(runId);
    const pen: Writer = isBook(type)
      ? new Book(scope, type, surface, { watched: () => watched(runId), press: () => hand.press() }, before?.mark as BookPlace | undefined)
      : new Pen(scope, () => surface()?.querySelector<HTMLElement>(".ProseMirror") ?? null, before?.mark as PenPlace | undefined);
    writer.current = pen;
    // Opened by the person while it is written: what is there already is not written again.
    let joined = !watched(runId) && !(before && Date.now() - before.at < BACK_MS);
    if (joined && latest.current.saved) {
      finishWorkDraft(workId!);
      return () => pen.dispose();
    }
    let frame = 0;
    let last = performance.now();
    let arrived = false;
    let wrote = false;
    let leg = -1;
    let doneAt = 0;
    let wholeAt = 0;
    const main = (beneath: HTMLElement | null | undefined) => beneath?.querySelector<HTMLElement>(".spectra-artifact-main");
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = now - last;
      last = now;
      const main = surface();
      if (!main || !given.current) return;
      wholeAt = given.current.whole ? wholeAt || now : 0;
      pen.whole = wholeAt > 0 && now - wholeAt > TAKEN_MS;
      if (joined) {
        pen.write(0);
        pen.toEnd();
        joined = false;
      }
      const spot = pen.spot();
      if (spot && !handIsElsewhere(runId, workId!)) {
        const place = placeIn(main, () => pen.spot());
        const reached = hand.aim(`writing:${workId}:${pen.leg}`, place, spot.height ? "write" : "point");
        if (leg !== pen.leg) {
          const going = (leg = pen.leg);
          arrived = false;
          void reached.then(() => {
            if (going === leg) arrived = true;
          });
        }
      } else if (spot) arrived = true;
      wrote ||= arrived;
      if (!arrived || doneAt || !pen.write(dt)) {
        if (doneAt) changeOver(now, dt);
        return;
      }
      doneAt = now;
      hand.rest();
    };
    /** The saved editor takes over once it shows the same page. */
    const changeOver = (now: number, dt: number) => {
      const board = watched(runId) ? showWhole(scope) : null;
      if (board) {
        // The cursor brings it back; once that has gone, it still gets there.
        if (!handOut(runId)) panTo(board, board, dt / 1000, false);
        if (now - doneAt < SETTLES_MS && (now - doneAt < 100 || panning(board))) return;
      }
      if (!latest.current.saved) return;
      const beneath = under.current?.querySelector<HTMLElement>("[data-saved-under]");
      const same = !beneath || samePage(scope, beneath);
      const room = main(beneath)?.dataset.spectraRoom === "joined" || taken.current;
      const ready = same && room && main(beneath)?.dataset.spectraEditorReady === "true" && hasWords(beneath!, scope);
      if (!ready && now - doneAt < READY_MS) return;
      if (beneath) {
        sameScroll(scope, beneath);
        sameView(scope, beneath);
      }
      cancelAnimationFrame(frame);
      finishWorkDraft(workId!);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      if (wrote && draftOfCall(id)) left.set(id, { mark: pen.mark(), at: Date.now() });
      pen.dispose();
      writer.current = null;
    };
  }, [under]);

  /** Their hands on the page: it is all there at once, and theirs as soon as it is saved. */
  const theirs = (event: React.SyntheticEvent) => {
    if (handIsActing()) return;
    if (!(event.target instanceof Element) || !event.target.closest(".spectra-artifact-main")) return;
    event.preventDefault();
    event.stopPropagation();
    taken.current = true;
    writer.current?.toEnd();
  };

  return (
    <div ref={layer} className="absolute inset-0 flex min-h-0 flex-col bg-[var(--bg-primary)]" data-being-written="" onPointerDownCapture={theirs} onMouseDownCapture={theirs} onClickCapture={theirs} onKeyDownCapture={theirs} onContextMenuCapture={theirs}>
      {/* A new artifact opens on its type's own first words. Its editor starts afresh for the written ones, and never holds on to those. */}
      {shown || artifact.aiState === "creating"
        ? <Fragment key={shown ? "written" : "blank"}>{children({ ...artifact, ...home, title: artifact.title || draft.title, content: shown?.content ?? artifact.content, nativeFormat: undefined, aiState: undefined, aiEffects: undefined, aiPreview: undefined } as SpectraArtifact)}</Fragment>
        : null}
    </div>
  );
}

const wordsOf = (root: HTMLElement) => root.querySelector(".spectra-artifact-main")?.textContent?.length ?? null;
/** Whether the editor underneath has drawn as much as the one on top. */
function hasWords(beneath: HTMLElement, top: HTMLElement) {
  const wanted = wordsOf(top);
  return wanted === null || (wordsOf(beneath) ?? 0) >= wanted * 0.9;
}

function sameScroll(from: HTMLElement, to: HTMLElement) {
  for (const element of from.querySelectorAll<HTMLElement>("*")) {
    if (element.scrollTop < 1 && element.scrollLeft < 1) continue;
    const name = element.classList[0];
    const same = name ? to.querySelectorAll<HTMLElement>(`.${CSS.escape(name)}`)[[...from.querySelectorAll(`.${CSS.escape(name)}`)].indexOf(element)] : undefined;
    if (same) same.scrollTo({ top: element.scrollTop, left: element.scrollLeft, behavior: "instant" });
  }
}
