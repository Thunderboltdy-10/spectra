"use client";

import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { documentJsonFromContent } from "@/features/spectra/components/artifact-studio";
import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import type { WhiteboardContent } from "@/features/spectra/whiteboard/model";
import { noteAiLocation } from "@/features/spectra/collaboration/follow-ai";
import { InlineStudio } from "../../kit/inline-studio";
import { editorIn } from "../../kit/doc-hand";
import { Surface } from "../../kit/presence";
import { useWorld } from "../../kit/world-context";
import type { Subject } from "../film/subjects";
import { useNow, type Playhead } from "./playhead";
import { frameAt, over, reelOf, type Reel } from "./reel";
import type { Take } from "./works";

/*
 * The assignment's works in their own editors, with the edits made to them.
 * The scroll says how far the edits are; each editor is shown the work as it
 * is then, and the app's own presence layer draws who is doing it.
 */

/** The layer lets somebody silent for 20 seconds go, and a reader may stop to read. */
const FRESH_MS = 8_000;

/** Every take of a work as a reel, with how far each one is at `k`. */
function useTakes(work: SpectraArtifact, takes: Take[], k: number) {
  const reels = useMemo(() => takes.map((take) => reelOf(work, take)), [work, takes]);
  const at = takes.map(({ during: [from, to] }, index) => frameAt(reels[index]!, (k - from) / (to - from)));
  return { reels, at, key: at.join() };
}

/** Where everybody is: one state each, from the last of their edits to have begun. */
function statesOf(takes: Take[], reels: Reel[], at: number[]) {
  const now = new Map<string, InteractionState>();
  takes.forEach((take, index) => {
    const state = reels[index]!.frames[at[index]!]!.state;
    if (state) now.set(take.actor.clientId, state);
  });
  return [...now.values()];
}

/** Holds a studio at a readable size, and the cursors over it at their own. */
function Desk({ id, states, zoom, live, children }: { id: string; states: InteractionState[]; zoom: number; live: boolean; children: ReactNode }) {
  const [, again] = useState(0);
  useEffect(() => {
    if (!live || !states.length) return;
    const timer = window.setInterval(() => again((was) => was + 1), FRESH_MS);
    return () => window.clearInterval(timer);
  }, [live, states.length]);
  const at = Date.now();
  return (
    <Surface id={id} states={live ? states.map((state) => ({ ...state, at })) : []}>
      <div className="wk-desk" style={{ "--zoom": zoom } as CSSProperties}>{children}</div>
    </Surface>
  );
}

type StudioProps = { work: SpectraArtifact; takes: Take[]; head: Playhead; zoom: number };

/* ---- The draft ---------------------------------------------------------- */

/** Puts `content` in the open editor, touching only the words that differ. */
function show(editor: Editor, content: unknown, title: string) {
  const { schema, doc } = editor.state;
  const next = schema.nodeFromJSON(documentJsonFromContent(content, title));
  const start = doc.content.findDiffStart(next.content);
  if (start === null) return;
  const end = doc.content.findDiffEnd(next.content)!;
  // The same letters on both sides of a change can be counted twice.
  const twice = Math.max(0, start - Math.min(end.a, end.b));
  editor.view.dispatch(editor.state.tr.replace(start, end.a + twice, next.slice(start, end.b + twice)).setMeta("addToHistory", false));
}

/** A remark is made at the words it is about. */
function remarkState(content: { blocks: { id: string; text: string }[] }, workId: string, agent: ActorIdentity, on: string, says: string): InteractionState | null {
  const block = content.blocks.find(({ text }) => text.includes(on));
  if (!block) return null;
  const from = block.text.indexOf(on);
  return {
    v: 2,
    actor: agent,
    act: { kind: "select", span: { anchor: { offset: from }, head: { offset: from + on.length } } },
    lifecycle: "active",
    target: { artifactId: workId, path: `/blocks/id:${block.id}/text`, primitive: "richtext" },
    note: says,
    at: 0,
  } as InteractionState;
}

/** What the agent says goes where the app keeps such things: comments, in the studio's own pane. */
function useComments(ref: RefObject<HTMLDivElement | null>, workId: string, reader: Subject["agents"]["reader"], remarks: number, pane: boolean) {
  const world = useWorld();
  useEffect(() => {
    if (!pane) return;
    const others = world.comments.filter((comment) => comment.artifactId !== workId);
    world.comments = [
      ...others,
      ...reader.notes.slice(0, remarks).map(({ on, says }, index) => ({
        _id: `${workId}-comment-${index}`,
        artifactId: workId,
        authorAccountId: "agent-reader",
        author: { accountId: "agent-reader", name: reader.name, kind: "ai" as const },
        body: says,
        anchor: { regionId: "work:root", fallbackExcerpt: on },
        mentionedAccountIds: [],
        mentions: [],
        status: "open" as const,
        createdAt: Date.now() + index,
        updatedAt: Date.now() + index,
      })),
    ];
    const button = ref.current?.querySelector<HTMLElement>('.spectra-artifact-header button[aria-label="Comments"]');
    if (button && (button.getAttribute("aria-pressed") === "true") !== remarks > 0) button.click();
    // The open pane reads again when Spectra says it has commented.
    else if (remarks) noteAiLocation({ actorId: "agent-reader", artifactId: workId, path: `/comments/${remarks}`, note: "Comment" });
  }, [ref, world, workId, reader, remarks, pane]);
}

export const DraftStudio = memo(function DraftStudio({ work, takes, head, zoom, subject, pane }: StudioProps & { subject: Subject; pane: boolean }) {
  const live = useNow(head, (now) => now.page === "work" && now.tab === "draft");
  const k = useNow(head, (now) => now.draft);
  const word = useNow(head, (now) => now.word);
  const remarks = useNow(head, (now) => now.remarks);
  const { reels, at, key } = useTakes(work, takes, k);
  const content = useMemo(() => {
    let whole = takes[0]!.from;
    takes.forEach((take, index) => (whole = over(whole, take.from, reels[index]!.frames[at[index]!]!.content, ["blocks"])));
    if (!word) return whole as { blocks: { id: string; text: string }[] };
    const { blocks } = whole as { blocks: { id: string; type: string; text: string }[] };
    return { blocks: [...blocks, { id: "d-word", type: "paragraph", text: subject.draft.word }] };
    // `key` stands for where each take is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, word, takes, reels, subject]);

  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0;
    const put = () => {
      const editor = editorIn(ref.current);
      if (editor?.isInitialized) show(editor, content, work.title);
      else timer = window.setTimeout(put, 200);
    };
    put();
    return () => window.clearTimeout(timer);
  }, [content, work.title]);

  const { reader } = subject.agents;
  const finished = k >= 1;
  useComments(ref, work._id, reader, remarks, pane);
  const states = useMemo(() => {
    if (remarks) {
      const { on, says } = reader.notes[Math.min(remarks, reader.notes.length) - 1]!;
      const said = remarkState(content, work._id, { clientId: "agent-reader", kind: "ai", name: reader.name, accountId: "agent-reader" }, on, says);
      return said ? [said] : [];
    }
    return finished ? [] : statesOf(takes, reels, at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, finished, remarks, content, takes, reels]);

  return (
    <div ref={ref} className="wk-studio" data-shown={live || undefined}>
      <Desk id={work._id} states={states} zoom={zoom} live={live}>
        <InlineStudio work={work} instanceKey={work._id} className="sp-studio" compact={false} />
      </Desk>
    </div>
  );
});

/* ---- The whiteboard ----------------------------------------------------- */

export const BoardStudio = memo(function BoardStudio({ work, takes, head, zoom, room }: StudioProps & { room: { x: number; y: number; width: number; height: number } }) {
  const live = useNow(head, (now) => now.page === "work" && now.tab === "board");
  const k = useNow(head, (now) => now.board);
  const { reels, at, key } = useTakes(work, takes, k);
  // The board is framed to the canvas it is given, whatever the window's size.
  const ref = useRef<HTMLDivElement>(null);
  const [{ width, height }, setCanvas] = useState({ width: 900, height: 480 });
  useEffect(() => {
    let timer = 0;
    const sized = new ResizeObserver(([entry]) => entry && entry.contentRect.width && setCanvas({ width: entry.contentRect.width, height: entry.contentRect.height }));
    const find = () => {
      const canvas = ref.current?.querySelector(".whiteboard-canvas");
      if (canvas) sized.observe(canvas);
      else timer = window.setTimeout(find, 200);
    };
    find();
    return () => {
      window.clearTimeout(timer);
      sized.disconnect();
    };
  }, []);
  const revision = useRef(0);
  const shown = useMemo(() => {
    let whole = takes[0]!.from;
    takes.forEach((take, index) => (whole = over(whole, take.from, reels[index]!.frames[at[index]!]!.content, ["nodes", "edges"])));
    const board = whole as WhiteboardContent;
    const scale = Math.min(1.15, width / room.width, height / room.height);
    const viewport = { ...board.viewport, zoom: scale, x: room.x - (width / scale - room.width) / 2, y: room.y - (height / scale - room.height) / 2 };
    return { ...work, content: { ...board, viewport }, updatedAt: work.updatedAt + (revision.current += 1) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, takes, reels, work, width, height, room]);
  return (
    <div ref={ref} className="wk-studio" data-shown={live || undefined}>
      <Desk id={work._id} states={k >= 1 ? [] : statesOf(takes, reels, at)} zoom={zoom} live={live}>
        <InlineStudio work={shown} instanceKey={work._id} className="sp-studio" compact={false} />
      </Desk>
    </div>
  );
});

/* ---- The spreadsheet ---------------------------------------------------- */

export const SheetStudio = memo(function SheetStudio({ work, takes, head, zoom }: StudioProps) {
  const live = useNow(head, (now) => now.page === "work" && now.tab === "sheet");
  const k = useNow(head, (now) => now.sheet);
  const { reels, at, key } = useTakes(work, takes, k);
  const revision = useRef(0);
  const shown = useMemo(() => {
    const last = Math.max(0, at.findLastIndex((frame) => frame > 0));
    return { ...work, content: reels[last]!.frames[at[last]!]!.content, updatedAt: work.updatedAt + (revision.current += 1) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reels, work]);
  return (
    <div className="wk-studio" data-shown={live || undefined}>
      <Desk id={work._id} states={k >= 1 ? [] : statesOf(takes, reels, at)} zoom={zoom} live={live}>
        <InlineStudio work={shown} instanceKey={work._id} className="sp-studio" compact={false} />
      </Desk>
    </div>
  );
});

