"use client";

import { useMemo } from "react";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { MEMORY_ALWAYS_GUIDE_CHARS, alwaysLoadedChars, topicLoad, type MemoryHead, type MemoryTopicEntry } from "../../../../shared/memory-files";
import type { SpectraProfile } from "../data/api";

/*
 * The passport: what Spectra knows about the person, drawn as an open
 * booklet. The left page is who they are, as Spectra tells its AI. The right
 * page holds a stamp for every note: its ink says who wrote it (Spectra, the
 * person, or a passport from another AI), its shape when it is read (every
 * message, in its places, or when it comes up). The strip along the bottom is
 * how much Spectra reads before every message.
 */

const ROLE: Record<string, string> = { student: "Student", teacher: "Teacher", school_admin: "School admin" };

/** The same tilt for the same note, every time the page draws. */
function tilt(slug: string) {
  let hash = 0;
  for (const char of slug) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return ((Math.abs(hash) % 11) - 5) * 0.9;
}

function languageName(locale: string | null | undefined) {
  if (!locale) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

/** The machine-readable line, from the person's name. Decoration: the meter beside it carries the meaning. */
function machineLine(name: string) {
  const letters = name
    .normalize("NFD")
    .replace(/[^A-Za-z ]/g, "")
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean);
  const surname = letters.at(-1) ?? "SPECTRA";
  const given = letters.slice(0, -1).join("<");
  return `P<SPX${surname}<<${given}`.padEnd(44, "<").slice(0, 44);
}

/** A guilloche: the fine looping lines security printing uses, in the spectrum's colours. */
function Guilloche() {
  const paths = useMemo(() => {
    const rings: string[] = [];
    for (let ring = 0; ring < 5; ring += 1) {
      const points: string[] = [];
      const base = 64 + ring * 15;
      for (let step = 0; step <= 360; step += 2) {
        const angle = (step * Math.PI) / 180;
        const radius = base + Math.sin(angle * (9 + ring)) * (8 + ring * 1.5) + Math.cos(angle * 4) * 4;
        points.push(`${(200 + Math.cos(angle) * radius).toFixed(1)},${(150 + Math.sin(angle) * radius * 0.72).toFixed(1)}`);
      }
      rings.push(`M${points.join("L")}Z`);
    }
    return rings;
  }, []);
  return (
    <svg aria-hidden className="passport-guilloche" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">
      {paths.map((path, index) => (
        <path key={index} d={path} style={{ stroke: `var(--passport-thread-${index % 3})` }} />
      ))}
    </svg>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="passport-field">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

const SHAPE_LABEL = { always: "Read before every message", place: "Read in its places", ask: "Read when it comes up" } as const;

function Stamp({ topic, places, index, onOpen }: { topic: MemoryTopicEntry; places: SpectraProfile["places"]; index: number; onOpen: (slug: string) => void }) {
  const load = topicLoad(topic);
  const ink = topic.source === "passport" ? "passport" : topic.source === "you" ? "you" : "spectra";
  const where = load === "place" ? places.filter((place) => topic.placeIds?.includes(place.id)).map((place) => place.title)[0] : undefined;
  const from = ink === "passport" ? topic.origin || "another AI" : ink === "you" ? "You" : "Spectra";
  return (
    <button
      type="button"
      className={cn("passport-stamp", `passport-stamp--${load}`, `passport-stamp--${ink}`)}
      style={{ rotate: `${tilt(topic.slug)}deg`, animationDelay: `${Math.min(index, 14) * 45}ms` }}
      onClick={() => onOpen(topic.slug)}
      aria-label={`${topic.title}. ${SHAPE_LABEL[load]}. Written by ${from}. Open the note.`}
    >
      <span className="passport-stamp-title">{topic.title}</span>
      <span className="passport-stamp-from">{where ? `${from}, ${where}` : from}</span>
    </button>
  );
}

export function PassportSpread({
  profile,
  head,
  onOpenTopic,
  onAddNote,
}: {
  profile: SpectraProfile | null;
  head: MemoryHead | null;
  onOpenTopic: (slug: string) => void;
  onAddNote: () => void;
}) {
  const me = profile?.me;
  const name = me?.name || "You";
  const classes = (profile?.places ?? []).filter((place) => place.isClass).map((place) => place.title);
  const weight = head ? alwaysLoadedChars(head) : 0;
  const share = Math.min(1, weight / MEMORY_ALWAYS_GUIDE_CHARS);
  const heavy = weight > MEMORY_ALWAYS_GUIDE_CHARS;
  const topics = head?.topics ?? [];
  const firstLine = head?.about.split("\n").find((line) => line.trim())?.trim();
  return (
    <section className="passport" aria-label="Your passport">
      <div className="passport-page passport-page--identity">
        <Guilloche />
        <div className="passport-identity">
          <div className="passport-photo" aria-hidden>
            {me?.avatarUrl ? (
              // External Clerk avatar URLs; next/image would need a broad remotePatterns allowlist.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={me.avatarUrl} alt="" />
            ) : (
              <span>{name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</span>
            )}
          </div>
          <div className="min-w-0">
            <p className="passport-issuer">Spectra passport</p>
            <h2 className="passport-name">{name}</h2>
            {firstLine ? <p className="passport-about">{firstLine}</p> : null}
          </div>
        </div>
        <dl className="passport-fields">
          <Field label="School" value={me?.school} />
          <Field label="Role" value={me?.role ? ROLE[me.role] ?? me.role : null} />
          <Field label="Language" value={languageName(me?.locale)} />
          <Field label="Classes" value={classes.length ? classes.join(", ") : null} />
        </dl>
        <div className="passport-mrz">
          <span aria-hidden className="passport-mrz-line">{machineLine(name)}</span>
          <div className="passport-meter">
            <span className="passport-meter-label">
              Read before every message: {weight.toLocaleString()} of {MEMORY_ALWAYS_GUIDE_CHARS.toLocaleString()} characters
            </span>
            <span
              role="meter"
              aria-label="Read before every message"
              aria-valuemin={0}
              aria-valuemax={MEMORY_ALWAYS_GUIDE_CHARS}
              aria-valuenow={weight}
              className={cn("passport-meter-bar", heavy && "passport-meter-bar--heavy")}
            >
              <span style={{ width: `${share * 100}%` }} />
            </span>
            {heavy ? <span className="passport-meter-note">This is getting heavy. Move notes that only matter sometimes to “When it comes up”.</span> : null}
          </div>
        </div>
      </div>
      <div className="passport-page passport-page--stamps">
        <div className="passport-stamps-head">
          <h3>Notes</h3>
          <span>{topics.length ? `${topics.length} ${topics.length === 1 ? "note" : "notes"}` : "No notes yet"}</span>
        </div>
        <div className="passport-stamps">
          {topics.map((topic, index) => (
            <Stamp key={topic.slug} topic={topic} places={profile?.places ?? []} index={index} onOpen={onOpenTopic} />
          ))}
          <button type="button" className="passport-stamp passport-stamp--blank" onClick={onAddNote}>
            <Icon name="add" size={16} />
            <span className="passport-stamp-title">Add a note</span>
          </button>
        </div>
        <ul className="passport-legend" aria-label="What the stamps mean">
          <li><span className="passport-key passport-key--always" />Every message</li>
          <li><span className="passport-key passport-key--place" />In its places</li>
          <li><span className="passport-key passport-key--ask" />When it comes up</li>
          <li><span className="passport-key passport-key--ink-passport" />Brought from another AI</li>
        </ul>
      </div>
    </section>
  );
}
