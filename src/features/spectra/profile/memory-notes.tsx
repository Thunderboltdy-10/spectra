"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { SelectField } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { MEMORY_CAPS, topicLoad, type MemoryChange, type MemoryLoad, type MemoryTopicEntry } from "../../../../shared/memory-files";
import { getSpectraMemoryTopic, type SpectraProfile } from "../data/api";

/*
 * One of Spectra's notes, opened from the passport: when Spectra reads it,
 * the note itself to change, and Forget. Who the person is and how they like
 * help open the same way: the page says all of it is in view.
 */

const LOADS: ReadonlyArray<{ value: MemoryLoad; label: string }> = [
  { value: "always", label: "Every message" },
  { value: "place", label: "In its places" },
  { value: "ask", label: "When it comes up" },
];

export type MemoryChangeSaver = (change: MemoryChange) => Promise<boolean>;

function Counter({ length, cap }: { length: number; cap: number }) {
  return (
    <span className={cn("text-micro tabular-nums", length > cap ? "text-[var(--danger)]" : "text-[var(--text-tertiary)]")}>
      {length.toLocaleString()} of {cap.toLocaleString()} characters
    </span>
  );
}

function sourceLine(topic: MemoryTopicEntry) {
  if (topic.source === "passport") return `Brought from ${topic.origin || "another AI"}. It counts for less until you or a conversation confirm it.`;
  if (topic.source === "you") return "Written by you.";
  return "Written by Spectra.";
}

function PlacePicker({ places, value, onChange }: { places: SpectraProfile["places"]; value: string[]; onChange: (ids: string[]) => void }) {
  if (!places.length) return <span className="text-micro text-[var(--text-tertiary)]">You have no spaces yet for a note to belong to.</span>;
  return (
    <SelectField
      ariaLabel="The space this note belongs to"
      size="sm"
      value={value[0] ?? ""}
      placeholder="Choose a space"
      onChange={(id) => onChange(id ? [id] : [])}
      options={places.map((place) => ({ value: place.id, label: place.title }))}
    />
  );
}

/** What is always read: who they are, or how they like help, to change as they like. */
export function OwnFileBody({ file, label, value, change }: { file: "about" | "preferences"; label: string; value: string; change: MemoryChangeSaver }) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  return (
    <div className="passport-note-body">
      <Textarea className="min-h-[120px] resize-y text-ui leading-6" value={draft} aria-label={label} onChange={(event) => setDraft(event.target.value)} />
      <div className="flex min-h-9 items-center justify-between gap-3">
        <Counter length={draft.length} cap={MEMORY_CAPS[file]} />
        {draft.trim() !== value.trim() ? (
          <Button
            size="sm"
            variant="primary"
            disabled={saving || draft.length > MEMORY_CAPS[file]}
            onClick={async () => {
              setSaving(true);
              await change({ file, rewrite: draft });
              setSaving(false);
            }}
          >
            {saving ? "Saving" : "Save"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function NoteBody({
  topic,
  places,
  change,
  onForget,
}: {
  topic: MemoryTopicEntry;
  places: SpectraProfile["places"];
  change: MemoryChangeSaver;
  onForget: (topic: MemoryTopicEntry) => void;
}) {
  const [content, setContent] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [pickingPlace, setPickingPlace] = useState(false);
  // A note that could not be read is never shown as empty: saving that would erase it.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const load = topicLoad(topic);
  useEffect(() => {
    let live = true;
    setFailed(false);
    void getSpectraMemoryTopic(topic.slug)
      .then((loaded) => {
        if (!live) return;
        setContent(loaded?.content ?? "");
        setDraft(loaded?.content ?? "");
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [topic.slug, attempt]);
  const setLoad = (next: MemoryLoad) => {
    if (next === "place" && !topic.placeIds?.length) return setPickingPlace(true);
    setPickingPlace(false);
    void change({ file: "topic", slug: topic.slug, load: next });
  };
  return (
    <div className="passport-note-body">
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
      {failed && content === null ? (
        <p className="profile-note-line flex items-center gap-2" role="alert">
          This note could not be opened.
          <Button size="sm" variant="ghost" onClick={() => setAttempt((count) => count + 1)}>
            Try again
          </Button>
        </p>
      ) : content === null ? (
        <p className="profile-note-line">Opening</p>
      ) : (
        <>
          <Textarea className="min-h-[120px] resize-y text-ui leading-6" value={draft} aria-label={`The note ${topic.title}`} onChange={(event) => setDraft(event.target.value)} />
          <div className="flex min-h-9 items-center justify-between gap-3">
            <Counter length={draft.length} cap={MEMORY_CAPS.topic} />
            <span className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => onForget(topic)}>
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
  );
}
