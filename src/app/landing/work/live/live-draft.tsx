"use client";

import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { documentJsonFromContent } from "@/features/spectra/components/artifact-studio";
import type { InteractionState } from "@/features/spectra/collaboration/interaction-model";
import { noteAiLocation } from "@/features/spectra/collaboration/follow-ai";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { editorIn } from "../../kit/doc-hand";
import { InlineStudio } from "../../kit/inline-studio";
import { WorldContext, useWorld } from "../../kit/world-context";
import type { Subject } from "../film/subjects";
import { agentAt, agentOf, type Desk, type Take } from "./draft";
import { useNow, type Playhead } from "./playhead";
import { frameAt, over, reelOf } from "./reel";

/*
 * The draft in Spectra's own document editor. The scroll says how far the
 * edits are; the editor is shown the draft as it is then, and the app's own
 * presence layer (over the stage, in stage.tsx) draws who is writing where.
 */

/** The layer lets somebody silent for 20 seconds go, and a reader may stop to read. */
const FRESH_MS = 8_000;

function useReels(work: Parameters<typeof reelOf>[0], takes: Take[], head: Playhead) {
  const reels = useMemo(() => takes.map((take) => reelOf(work, take)), [work, takes]);
  // One string for where every take is: the draft is drawn again only when one moves on a frame.
  const key = useNowKey(head, (typed, found) =>
    takes.map(({ on, during: [from, to] }, index) => frameAt(reels[index]!, ((on === "typed" ? typed : found) - from) / (to - from))).join());
  const at = useMemo(() => key.split(",").map(Number), [key]);
  return { reels, at };
}

function useNowKey(head: Playhead, read: (typed: number, found: number) => string) {
  const [key, setKey] = useState(() => read(head.get().typed, head.get().found));
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  useEffect(() => {
    const look = () => setKey(latest.current(head.get().typed, head.get().found));
    look();
    return head.subscribe(look);
  }, [head]);
  return key;
}

/** The room the diagram takes in the text; the whiteboard lands on it (film/score.ts). */
const PLATE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="372" height="250"/>')}`;

/** Puts `content` in the open editor, touching only the words that differ, with room for the diagram once it is due. */
function show(editor: Editor, content: unknown, title: string, plate: boolean) {
  const { schema, doc } = editor.state;
  const json = documentJsonFromContent(content, title);
  if (plate && schema.nodes.image) {
    const image = { type: "image", attrs: { src: PLATE, alt: "" } };
    json.content = [...(json.content ?? []), schema.nodes.image.isInline ? { type: "paragraph", content: [image] } : image];
  }
  const next = schema.nodeFromJSON(json);
  const start = doc.content.findDiffStart(next.content);
  if (start === null) return;
  const end = doc.content.findDiffEnd(next.content)!;
  // The same letters on both sides of a change can be counted twice.
  const twice = Math.max(0, start - Math.min(end.a, end.b));
  editor.view.dispatch(editor.state.tr.replace(start, end.a + twice, next.slice(start, end.b + twice)).setMeta("addToHistory", false));
}

/** The document opens as pages, as the story shows it, or flowing on a phone. */
function asPages(id: string, pages: boolean) {
  try {
    const key = `spectra.document-canvas.${id}`;
    if (pages) window.localStorage.setItem(key, "page");
    else window.localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable; the document then opens flowing.
  }
}

/** The agent's comments, kept where the app keeps them and read in the studio's own pane. */
function Remarks({ studio, work, subject, count, open }: { studio: RefObject<HTMLDivElement | null>; work: string; subject: Subject; count: number; open: boolean }) {
  const world = useWorld();
  useEffect(() => {
    const agent = agentOf(subject);
    world.comments = [
      ...world.comments.filter((comment) => comment.artifactId !== work),
      ...subject.agents.reader.notes.slice(0, count).map(({ on, said }, index) => ({
        _id: `${work}-comment-${index}`,
        artifactId: work,
        authorAccountId: agent.accountId!,
        author: { accountId: agent.accountId!, name: agent.name, kind: "ai" as const },
        body: said,
        anchor: { regionId: "work:root", fallbackExcerpt: on },
        mentionedAccountIds: [],
        mentions: [],
        status: "open" as const,
        createdAt: Date.now() + index,
        updatedAt: Date.now() + index,
      })),
    ];
    const button = studio.current?.querySelector<HTMLElement>('.spectra-artifact-header button[aria-label="Comments"]');
    if (button && (button.getAttribute("aria-pressed") === "true") !== open) button.click();
    // The open pane reads again when it is told of a comment.
    else if (open) noteAiLocation({ actorId: agent.accountId!, artifactId: work, path: `/comments/${count}`, note: "Comment" });
  }, [world, studio, work, subject, count, open]);
  return null;
}

export const LiveDraft = memo(function LiveDraft({ desk, subject, name, head, pages, onStates, onReady }: { desk: Desk; subject: Subject; name: string; head: Playhead; pages: boolean; onStates: (states: InteractionState[]) => void; onReady: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // It opens small: the studio measures itself once, and lays its comments over the page when there is little room beside it.
  const [ready, setReady] = useState(false);
  const showcase = useMemo(() => desk.showcase(), [desk]);
  const { work, takes } = desk.drafts[subject.id];
  const { reels, at } = useReels(work, takes, head);
  const word = useNow(head, (now) => now.word);
  const live = useNow(head, (now) => now.live);
  const review = useNow(head, (now) => now.review);
  const remarks = useNow(head, (now) => now.remarks);
  const reading = useNow(head, (now) => now.reading);
  const named = useMemo(() => {
    asPages(work._id, pages);
    return { ...work, title: name };
  }, [work, name, pages]);

  const content = useMemo(() => {
    let whole = takes[0]!.from;
    takes.forEach((take, index) => (whole = over(whole, take.from, reels[index]!.frames[at[index]!]!.content, ["blocks"])));
    if (!word) return whole;
    const { blocks, ...rest } = whole as { blocks: { id: string; text: string }[] };
    return { ...rest, blocks: blocks.map((block) => (block.id === "own" ? { ...block, text: subject.draft.own + subject.draft.word } : block)) };
  }, [at, word, takes, reels, subject]);

  useEffect(() => {
    let timer = 0;
    const put = () => {
      const editor = editorIn(ref.current);
      if (!editor?.isInitialized) {
        timer = window.setTimeout(put, 150);
        return;
      }
      show(editor, content, name, review);
      setReady(true);
      onReady();
    };
    put();
    return () => window.clearTimeout(timer);
  }, [content, name, review, onReady]);

  // Where everybody is, from the last of their edits to have begun.
  useEffect(() => {
    const now = new Map<string, InteractionState>();
    const agent = live && reading ? agentAt(subject, content, reading) : null;
    if (agent) now.set(agent.actor.clientId, agent);
    else if (live)
      takes.forEach((take, index) => {
        const reel = reels[index]!;
        const { state } = reel.frames[at[index]!]!;
        const done = at[index] === reel.frames.length - 1;
        if (state && !(done && take.on === "typed")) now.set(take.actor.clientId, state);
      });
    const tell = () => onStates([...now.values()].map((state) => ({ ...state, at: Date.now() })));
    tell();
    if (!now.size) return;
    const timer = window.setInterval(tell, FRESH_MS);
    return () => window.clearInterval(timer);
  }, [at, live, reels, takes, reading, content, subject, onStates]);

  return (
    <div ref={ref} className="wk-live-studio" data-opening={ready ? undefined : ""} inert>
      <ShowcaseProvider world={showcase}>
        <WorldContext.Provider value={desk.world}>
          <InlineStudio work={named} instanceKey={work._id} className="sp-studio" compact={false} />
          <Remarks studio={ref} work={work._id} subject={subject} count={remarks} open={review && pages} />
        </WorldContext.Provider>
      </ShowcaseProvider>
    </div>
  );
});
