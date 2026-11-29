"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { SelectField } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { MEMORY_CAPS, topicLoad, type MemoryChange, type MemoryHead, type MemoryLoad, type MemoryTopicEntry } from "../../../../shared/memory-files";
import { getSpectraMemoryTopic, type SpectraProfile } from "../data/api";

/*
 * Spectra's notes about the person, every one open to read and change: what
 * is here is exactly what its AI sees. Each note says when it is read. What
 * the person writes here is marked as theirs.
 */

const LOADS: ReadonlyArray<{ value: MemoryLoad; label: string }> = [
  { value: "always", label: "Every message" },
  { value: "place", label: "In its places" },
  { value: "ask", label: "When it comes up" },
];

type Change = (change: MemoryChange) => Promise<boolean>;

function Counter({ length, cap }: { length: number; cap: number }) {
  return (
    <span className={cn("text-micro tabular-nums", length > cap ? "text-[var(--danger)]" : "text-[var(--text-tertiary)]")}>
      {length.toLocaleString()} of {cap.toLocaleString()} characters
    </span>
  );
}

function NoteFile({ label, description, placeholder, value, cap, onSave }: { label: string; description: string; placeholder: string; value: string; cap: number; onSave: (text: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(value), [value]);
  const changed = draft.trim() !== value.trim();
  return (
    <div className="profile-note">
      <label className="block">
        <span className="profile-note-title">{label}</span>
        <span className="profile-note-line">{description}</span>
        <Textarea className="mt-2.5 min-h-[112px] resize-y text-ui leading-6" value={draft} placeholder={placeholder} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <div className="mt-2 flex min-h-9 items-center justify-between gap-3">
        <Counter length={draft.length} cap={cap} />
        {changed ? (
          <span className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => setDraft(value)}>
              Discard
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={saving || draft.length > cap}
              onClick={async () => {
                setSaving(true);
                await onSave(draft);
                setSaving(false);
              }}
            >
              {saving ? "Saving" : "Save"}
            </Button>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function sourceLine(topic: MemoryTopicEntry) {
  if (topic.source === "passport") return `Brought from ${topic.origin || "another AI"}. It counts for less until you or a conversation confirm it.`;
  if (topic.source === "you") return "Written by you.";
  return "Written by Spectra.";
}

function PlacePicker({ places, value, onChange }: { places: SpectraProfile["places"]; value: string[]; onChange: (ids: string[]) => void }) {
  if (!places.length) return <span className="text-micro text-[var(--text-tertiary)]">You have no workspaces yet for a note to belong to.</span>;
  return (
    <SelectField
      ariaLabel="The workspace this note belongs to"
      size="sm"
      value={value[0] ?? ""}
      placeholder="Choose a workspace"
      onChange={(id) => onChange(id ? [id] : [])}
      options={places.map((place) => ({ value: place.id, label: place.title }))}
    />
  );
}

function TopicNote({
  topic,
  places,
  open,
  onToggle,
  change,
  onForget,
}: {
  topic: MemoryTopicEntry;
  places: SpectraProfile["places"];
  open: boolean;
  onToggle: () => void;
  change: Change;
  onForget: (topic: MemoryTopicEntry) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const load = topicLoad(topic);
  const [pickingPlace, setPickingPlace] = useState(false);
  useEffect(() => {
    if (!open) return;
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (content !== null) return;
    let live = true;
    void getSpectraMemoryTopic(topic.slug)
      .then((loaded) => {
        if (!live) return;
        setContent(loaded?.content ?? "");
        setDraft(loaded?.content ?? "");
      })
      .catch(() => live && setContent(""));
    return () => {
      live = false;
    };
  }, [open, content, topic.slug]);
  const setLoad = (next: MemoryLoad) => {
    if (next === "place" && !topic.placeIds?.length) return setPickingPlace(true);
    setPickingPlace(false);
    void change({ file: "topic", slug: topic.slug, load: next });
  };
  return (
    <div
      ref={ref}
      id={`note-${topic.slug}`}
      className={cn("profile-note", open && "profile-note--open")}
      data-load={load}
      data-ink={topic.source === "passport" ? "passport" : topic.source === "you" ? "you" : "spectra"}
    >
      <button type="button" className="profile-note-head" aria-expanded={open} onClick={onToggle}>
        <span aria-hidden className="passport-bullet" />
        <span className="profile-note-title">{topic.title}</span>
        <span className="profile-note-line">{topic.summary}</span>
      </button>
      {open ? (
        <div className="profile-note-body">
          <p className="profile-note-source">{sourceLine(topic)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented label="When Spectra reads it" size="compact" value={pickingPlace ? "place" : load} onChange={setLoad} options={LOADS} />
            {pickingPlace || load === "place" ? (
              <PlacePicker
                places={places}
                value={topic.placeIds ?? []}
                onChange={(placeIds) => {
                  setPickingPlace(false);
                  if (placeIds.length) void change({ file: "topic", slug: topic.slug, load: "place", placeIds });
                }}
              />
            ) : null}
          </div>
          {content === null ? (
            <p className="profile-note-line">Opening</p>
          ) : (
            <>
              <Textarea className="min-h-[140px] resize-y text-ui leading-6" value={draft} aria-label={`The note ${topic.title}`} onChange={(event) => setDraft(event.target.value)} />
              <div className="flex min-h-9 items-center justify-between gap-3">
                <Counter length={draft.length} cap={MEMORY_CAPS.topic} />
                <span className="flex gap-1">
                  <Button size="sm" variant="destructive" onClick={() => onForget(topic)}>
                    Forget
                  </Button>
                  {draft.trim() !== content.trim() ? (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={saving || draft.length > MEMORY_CAPS.topic}
                      onClick={async () => {
                        setSaving(true);
                        if (await change({ file: "topic", slug: topic.slug, rewrite: draft })) setContent(draft);
                        setSaving(false);
                      }}
                    >
                      {saving ? "Saving" : "Save"}
                    </Button>
                  ) : null}
                </span>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function NewNote({ places, change, onDone }: { places: SpectraProfile["places"]; change: Change; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [text, setText] = useState("");
  const [load, setLoad] = useState<MemoryLoad>("ask");
  const [placeIds, setPlaceIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const ready = title.trim() && summary.trim() && text.trim() && (load !== "place" || placeIds.length);
  return (
    <form
      className="profile-note profile-note--new"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!ready) return;
        setSaving(true);
        const done = await change({ file: "topic", slug: title, title, summary, rewrite: text, load, ...(load === "place" ? { placeIds } : {}) });
        setSaving(false);
        if (done) onDone();
      }}
    >
      <span className="profile-note-title">A new note</span>
      <span className="profile-note-line">Something Spectra should know: a goal, how a class works, an idea you want to come back to.</span>
      <div className="mt-3 grid gap-2">
        <Input ref={first} value={title} maxLength={MEMORY_CAPS.topicTitle} placeholder="Title, such as Extended essay" aria-label="Title" onChange={(event) => setTitle(event.target.value)} />
        <Input value={summary} maxLength={MEMORY_CAPS.topicSummary} placeholder="One line on when it matters" aria-label="When it matters" onChange={(event) => setSummary(event.target.value)} />
        <Textarea className="min-h-[112px] resize-y text-ui leading-6" value={text} maxLength={MEMORY_CAPS.topic} placeholder="The note itself" aria-label="The note" onChange={(event) => setText(event.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented label="When Spectra reads it" size="compact" value={load} onChange={setLoad} options={LOADS} />
          {load === "place" ? <PlacePicker places={places} value={placeIds} onChange={setPlaceIds} /> : null}
        </div>
      </div>
      <div className="mt-2 flex justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" variant="primary" disabled={!ready || saving}>
          {saving ? "Saving" : "Save note"}
        </Button>
      </div>
    </form>
  );
}

export function MemoryNotes({
  head,
  places,
  change,
  openSlug,
  onOpen,
  adding,
  onAdding,
  onForget,
}: {
  head: MemoryHead;
  places: SpectraProfile["places"];
  change: Change;
  openSlug: string | null;
  onOpen: (slug: string | null) => void;
  adding: boolean;
  onAdding: (adding: boolean) => void;
  onForget: (topic: MemoryTopicEntry) => void;
}) {
  if (!head.enabled)
    return <p className="profile-note-line">Memory is turned off in Settings, so Spectra isn’t keeping notes about you.</p>;
  return (
    <div className="profile-notes">
      <NoteFile
        label="About you"
        description="Read before every message."
        placeholder="Spectra adds to this as it learns about you."
        value={head.about}
        cap={MEMORY_CAPS.about}
        onSave={(rewrite) => change({ file: "about", rewrite })}
      />
      <NoteFile
        label="How Spectra works with you"
        description="Read before every message. Start a line with where it applies, like “Biology:”."
        placeholder="Everywhere: short answers first. Word documents: keep my headings."
        value={head.preferences}
        cap={MEMORY_CAPS.preferences}
        onSave={(rewrite) => change({ file: "preferences", rewrite })}
      />
      {adding ? <NewNote places={places} change={change} onDone={() => onAdding(false)} /> : null}
      {head.topics.map((topic) => (
        <TopicNote
          key={topic.slug}
          topic={topic}
          places={places}
          open={openSlug === topic.slug}
          onToggle={() => onOpen(openSlug === topic.slug ? null : topic.slug)}
          change={change}
          onForget={onForget}
        />
      ))}
      {!adding ? (
        <div>
          <Button size="sm" variant="secondary" command="memory.remember" onClick={() => onAdding(true)}>
            Add a note
          </Button>
        </div>
      ) : null}
    </div>
  );
}
