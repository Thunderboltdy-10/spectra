"use client";

import { useConvex } from "convex/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { X } from "@/components/icons/glyph-icons";
import { LoadingRows } from "@/components/ui/page-state";
import { SuggestInput, useSuggestions } from "@/components/ui/suggest-input";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { presentArtifact } from "../artifacts/presentation";
import { previewExtent, workPreview } from "../artifacts/work-preview";
import { getSpectraThreadsAboutWork, keptSpectraThreads, type SpectraArtifact, type SpectraThread } from "../data/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { useCalmQuery } from "../data/use-calm-query";
import { MoveToPicker } from "../organization/move-to-picker";
import { WorkOrigin } from "../organization/source-origin";
import type { TreeNode } from "../organization/tree-client";
import { useWorkspaceTransfer } from "../organization/workspace-transfer";
import { SuggestionLine } from "../proposals/suggestion-card";
import { useSuggestionsFor } from "../proposals/suggestions";
import { AboutAction, AboutRow, AboutSection } from "./about-row";
import { formatRelativeTime, formatShortDate } from "./spectra-view-model";
import { forgetWorkPlaces, useWorkPlaces, WorkPlaceLink } from "./work-origin";

/*
 * About an artifact (docs/product/EDITORS.md, "About"): the one place for
 * everything around it that is not its content. What is suggested for it comes
 * first, then what it is, where it is kept, who has it and what it syncs with,
 * each with the one thing that can be done about it. Under that, what goes
 * with it and the threads about it. What only records it is one quiet line at
 * the foot.
 */

/** The parts of About something else can open it at. */
export type AboutPart = "goes-with" | "threads";

export function AboutArtifact({
  work,
  at,
  summary = "",
  onSummaryChange,
  tags,
  onTagsChange,
  onShare,
  stored,
  children,
}: {
  work: SpectraArtifact;
  /** Opened for one part of it: that part is brought into view. */
  at?: AboutPart | null;
  summary?: string;
  /** Left out when the reader cannot change it. */
  onSummaryChange?: (summary: string) => void;
  tags?: readonly string[];
  /** Left out when the reader cannot change them. */
  onTagsChange?: (tags: string[]) => void;
  /** Left out when the reader cannot share it. */
  onShare?: () => void;
  /** How it is stored, as a line of its own. */
  stored?: ReactNode;
  children?: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (at) page.current?.querySelector(`[data-about="${at}"]`)?.scrollIntoView({ block: "start" });
  }, [at]);
  return (
    <div ref={page} className="about spectra-thin-scrollbar">
      <Suggested artifactId={work._id} />
      {onSummaryChange ? (
        <textarea
          value={summary}
          aria-label="Description"
          placeholder="What is this about?"
          rows={1}
          className="about-description"
          onChange={(event) => onSummaryChange(event.target.value)}
        />
      ) : summary ? (
        <p className="about-description">{summary}</p>
      ) : null}
      <Tags tags={tags ?? work.tags ?? []} onChange={onTagsChange} />
      <div className="about-rows">
        <Kept work={work} />
        <People work={work} onShare={onShare} />
        <WorkOrigin
          workId={String(work._id)}
          frame={(glyph, content) => (
            <AboutRow glyph={glyph} label="Synced">
              {content}
            </AboutRow>
          )}
        />
        {stored}
      </div>
      {children}
      <Facts work={work} />
    </div>
  );
}

function Suggested({ artifactId }: { artifactId: string }) {
  const suggested = useSuggestionsFor(artifactId);
  return suggested.map(({ proposal, does }) => <SuggestionLine key={proposal.proposalId} proposal={proposal} does={does} />);
}

function Tags({ tags, onChange }: { tags: readonly string[]; onChange?: (tags: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const known = useSuggestions("work tag", tags);
  if (!tags.length && !onChange) return null;
  function add(word = draft) {
    const tag = word.trim();
    if (!tag || !onChange) return;
    onChange([...new Set([...tags, tag])]);
    setDraft("");
  }
  return (
    <div className="about-tags" role="group" aria-label="Tags">
      {tags.map((tag) => (
        <span key={tag} data-artifact-tag={tag} className="work-tag">
          {tag}
          {onChange ? (
            <button type="button" aria-label={`Remove ${tag}`} onClick={() => onChange(tags.filter((item) => item !== tag))}>
              <X className="size-3" />
            </button>
          ) : null}
        </span>
      ))}
      {onChange ? (
        <SuggestInput
          value={draft}
          options={known}
          aria-label="Add a tag"
          placeholder="Add a tag"
          className="work-tag-input"
          onChange={setDraft}
          onPick={add}
          onBlur={() => add()}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== ",") return;
            event.preventDefault();
            add();
          }}
        />
      ) : null}
    </div>
  );
}

/** Where it is kept, and moving it. */
function Kept({ work }: { work: SpectraArtifact }) {
  const places = useWorkPlaces(work);
  const convex = useConvex();
  const transfer = useWorkspaceTransfer();
  const [moving, setMoving] = useState<{ x: number; y: number; nodes: TreeNode[] } | null>(null);
  const shared = work.ownership === "shared";
  async function ask(from: HTMLButtonElement) {
    const { left, bottom } = from.getBoundingClientRect();
    const placement = await convex.query(api.orgTree.placementForSource, { kind: "work", sourceId: work._id }).catch(() => null);
    if (placement) setMoving({ x: left, y: bottom + 4, nodes: [placement.node as TreeNode] });
    else toast.error("This one can't be moved from here. Find it in the Library.");
  }
  return (
    <AboutRow glyph="folder" label="Kept in" action={shared ? null : <AboutAction onPress={(from) => void ask(from)}>Move</AboutAction>}>
      {places.length ? places.map((place) => <WorkPlaceLink key={place.key} place={place} className="about-place" bare />) : shared ? `Shared with you${work.owner?.name ? ` by ${work.owner.name}` : ""}` : "Your Library"}
      {moving ? (
        <MoveToPicker
          at={moving}
          nodes={moving.nodes}
          onClose={() => setMoving(null)}
          onPick={(to) => {
            setMoving(null);
            void transfer.moveTo(moving.nodes, to).then(forgetWorkPlaces);
          }}
        />
      ) : null}
    </AboutRow>
  );
}

/** Who has it, and sharing it. */
function People({ work, onShare }: { work: SpectraArtifact; onShare?: () => void }) {
  const people = useCalmQuery(api.sharingPeople.forArtifact, useAuthedArgs({ artifactId: work._id as Id<"spectraArtifacts"> }));
  const others = people?.people.filter((person) => person.role !== "owner").map((person) => person.name) ?? [];
  const count = work.sharedWithCount ?? 0;
  const says = people?.schoolWide
    ? "Everyone at your school"
    : others.length
      ? others.length > 3 ? `${others.slice(0, 2).join(", ")} and ${others.length - 2} more` : others.join(", ")
      : work.isShared && !people
        ? `${count} ${count === 1 ? "person" : "people"}`
        : "Only you";
  const reading = work.accessLevel === "read";
  return (
    <AboutRow glyph={says === "Only you" ? "locked" : "people"} label="Who has it" action={onShare ? <AboutAction onPress={onShare}>Share</AboutAction> : null}>
      {work.ownership === "shared" ? (reading ? "You can read it" : "You can edit it") : says}
    </AboutRow>
  );
}

/** Where a work came from, in words. */
const MADE_FROM: Record<string, string> = {
  chat: "by Spectra in a thread",
  ai: "by Spectra",
  workspace: "in a workspace",
  artifact: "from another artifact",
  manual: "by you",
};

/** What it is, how much it holds, and when: a record, so it is said once and quietly. */
function Facts({ work }: { work: SpectraArtifact }) {
  const meta = presentArtifact(work);
  const preview = workPreview(work.blueprintKey, work.content);
  const extent = preview ? previewExtent(preview) : null;
  const source = work.createdFrom?.source;
  const files = work.createdFrom?.sourceAttachmentNames?.length ?? 0;
  const from = work.ownership === "shared" ? (work.owner?.name ? ` by ${work.owner.name}` : "") : source ? ` ${MADE_FROM[source] ?? "in Spectra"}` : "";
  return (
    <p className="about-facts">
      {[meta.label, extent].filter(Boolean).join(", ")}. Made {formatShortDate(work.createdAt)}
      {from}
      {files ? `, from ${files} file${files === 1 ? "" : "s"}` : ""}. Changed {formatRelativeTime(work.updatedAt)}.
    </p>
  );
}

const THREADS_SHOWN = 3;

function aboutWork(thread: SpectraThread, workId: string) {
  return thread.artifactId === workId || thread.contextArtifactIds?.includes(workId);
}

/** The threads about it: the latest few, and starting one. */
export function ArtifactThreads({ work, onOpenThread, onAsk }: { work: SpectraArtifact; onOpenThread: (thread: { id: string; title: string }) => void; onAsk?: () => void }) {
  const [state, setState] = useState<{ status: "loading" | "ready" | "failed"; threads: SpectraThread[] }>({ status: "loading", threads: [] });
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    // The thread list is one request shared by every caller, so it is never
    // aborted here; a panel that has moved on only ignores the answer.
    let current = true;
    const kept = keptSpectraThreads({ limit: 120, brief: true });
    setState(kept ? { status: "ready", threads: kept.threads.filter((thread) => aboutWork(thread, work._id)) } : { status: "loading", threads: [] });
    getSpectraThreadsAboutWork(work._id)
      .then((result) => {
        if (current) setState({ status: "ready", threads: result.threads });
      })
      .catch(() => {
        // The kept list stays up when a refresh fails.
        if (current && !kept) setState({ status: "failed", threads: [] });
      });
    return () => {
      current = false;
    };
  }, [attempt, work._id]);

  const threads = state.threads.slice().sort((a, b) => (b.lastMessageAt ?? b.updatedAt) - (a.lastMessageAt ?? a.updatedAt));
  const shown = all ? threads : threads.slice(0, THREADS_SHOWN);
  return (
    <AboutSection id="threads" title="Threads" action={onAsk ? <AboutAction onPress={onAsk}>Ask Spectra</AboutAction> : null}>
      {state.status === "loading" ? (
        <LoadingRows label="Loading threads" count={2} />
      ) : state.status === "failed" ? (
        <p className="about-note">
          The threads couldn&apos;t load. <AboutAction onPress={() => setAttempt((value) => value + 1)}>Try again</AboutAction>
        </p>
      ) : threads.length ? (
        <>
          <ul>
            {shown.map((thread) => (
              <li key={thread._id} className="reference-row">
                <button type="button" data-life-launch className="reference-row-main" onClick={() => onOpenThread({ id: thread._id, title: thread.title })}>
                  <Icon name="conversations" size={16} />
                  <span className="about-item">
                    <span>{thread.title}</span>
                    <small>{formatRelativeTime(thread.lastMessageAt ?? thread.updatedAt)}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {threads.length > THREADS_SHOWN ? (
            <AboutAction expanded={all} onPress={() => setAll((value) => !value)}>
              {all ? "Show fewer" : `Show all ${threads.length}`}
            </AboutAction>
          ) : null}
        </>
      ) : (
        <p className="about-note">What you ask about this artifact is kept here.</p>
      )}
    </AboutSection>
  );
}
