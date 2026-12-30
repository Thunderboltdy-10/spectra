"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import { useConvex } from "convex/react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FINISHED_WORKS_SLUG, MEMORY_ALWAYS_GUIDE_CHARS, alwaysLoadedChars, topicLoad, withoutSourceTag, type MemoryHead, type MemoryLoad, type MemoryTopicEntry } from "../../../../shared/memory-files";
import { tellSpectraMemory, type SpectraProfile } from "../data/api";
import { meaningfulTexts } from "../settings/ui/settings-meaning";
import { PassportWorks, usePassportWorks } from "./passport-works";
import { NoteBody, OwnFileBody, type MemoryChangeSaver } from "./memory-notes";
import { ProfilePhoto } from "./profile-photo";

/*
 * The passport: what Spectra knows about the person, drawn as an open
 * booklet in its cover. The left page is who they are, as Spectra tells its
 * AI, with security lines that show in foil only around the pointer while
 * it is over the page, a foil seal and a ghost of the photo the way real
 * passports carry one. The right page has two leaves. Works (passport-works.tsx) are
 * what was done; Notes lists every note as a bullet, grouped by when it is read, with a search that finds notes by meaning as well as by word. A
 * note opens in place to change; it is forgotten from its row, and the toast
 * that follows can undo it. Telling Spectra something files it as notes.
 */

const ROLE: Record<string, string> = { student: "Student", teacher: "Teacher", school_admin: "School admin" };

function languageName(locale: string | null | undefined) {
  if (!locale) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

function letters(value: string) {
  return value
    .normalize("NFD")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .toUpperCase()
    .split(/\s+/)
    .filter(Boolean);
}

/** The two machine-readable lines, from the person's name and school. Decoration: the meter below carries the meaning. */
function machineLines(name: string, school: string | null | undefined, notes: number) {
  const parts = letters(name);
  const surname = parts.at(-1) ?? "SPECTRA";
  const given = parts.slice(0, -1).join("<");
  const first = `P<SPX${surname}<<${given}`.padEnd(44, "<").slice(0, 44);
  const place = letters(school ?? "").join("").slice(0, 9).padEnd(9, "<");
  const second = `${place}<${String(notes).padStart(3, "0")}SPX<<${new Date().getFullYear()}`.padEnd(44, "<").slice(0, 44);
  return [first, second];
}

/** Fine looping lines, as security printing uses, as a mask: seen only as foil, around the pointer. */
function useGuilloche() {
  return useMemo(() => {
    const rings: string[] = [];
    for (let ring = 0; ring < 6; ring += 1) {
      const points: string[] = [];
      const base = 54 + ring * 14;
      for (let step = 0; step <= 360; step += 2) {
        const angle = (step * Math.PI) / 180;
        const radius = base + Math.sin(angle * (9 + ring)) * (8 + ring * 1.5) + Math.cos(angle * 4) * 4;
        points.push(`${(200 + Math.cos(angle) * radius).toFixed(1)},${(150 + Math.sin(angle) * radius * 0.72).toFixed(1)}`);
      }
      rings.push(`M${points.join("L")}Z`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">${rings
      .map((path) => `<path d="${path}" fill="none" stroke="#fff" stroke-width="0.9"/>`)
      .join("")}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }, []);
}

/** A foil rosette: three rings of petals around a printed name, turning a little as the pointer moves. */
function Seal() {
  const rings = useMemo(
    () =>
      [
        { radius: 30, depth: 4, petals: 18 },
        { radius: 23, depth: 3, petals: 12 },
        { radius: 15, depth: 2.5, petals: 8 },
      ].map(({ radius, depth, petals }) => {
        const points: string[] = [];
        for (let step = 0; step <= 360; step += 3) {
          const angle = (step * Math.PI) / 180;
          const r = radius + Math.sin(angle * petals) * depth;
          points.push(`${(50 + Math.cos(angle) * r).toFixed(2)},${(50 + Math.sin(angle) * r).toFixed(2)}`);
        }
        return `M${points.join("L")}Z`;
      }),
    [],
  );
  return (
    <svg aria-hidden className="passport-seal" viewBox="0 0 100 100">
      <defs>
        <linearGradient id="passport-seal-foil" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: "var(--hue-violet)" }} />
          <stop offset="0.35" style={{ stopColor: "var(--hue-blue)" }} />
          <stop offset="0.65" style={{ stopColor: "var(--hue-green)" }} />
          <stop offset="1" style={{ stopColor: "var(--hue-orange)" }} />
        </linearGradient>
        <path id="passport-seal-ring" d="M50,50 m-41,0 a41,41 0 1,1 82,0 a41,41 0 1,1 -82,0" />
      </defs>
      <circle cx="50" cy="50" r="47" className="passport-seal-edge" />
      <g className="passport-seal-rosette">
        {rings.map((path, index) => (
          <path key={index} d={path} />
        ))}
      </g>
      <text className="passport-seal-words">
        <textPath href="#passport-seal-ring" startOffset="0">
          Spectra passport, kept by you. Spectra passport, kept by you.
        </textPath>
      </text>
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

const GROUPS: ReadonlyArray<{ load: MemoryLoad; label: string }> = [
  { load: "always", label: "Read before every message" },
  { load: "place", label: "Read in its spaces" },
  { load: "ask", label: "Read when it comes up" },
];

/** The right page has two leaves: what Spectra knows, and what was done. */
const LEAVES = [{ id: "notes", label: "Notes" }, { id: "works", label: "Works" }] as const;

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/**
 * Notes that match a search: by their words at once, and by meaning a moment
 * later (convex/semantic.ts rankTexts). `null` while nothing is asked.
 */
function useNoteSearch(query: string, topics: MemoryTopicEntry[]) {
  const convex = useConvex();
  const wanted = query.trim();
  const [meant, setMeant] = useState<{ query: string; slugs: ReadonlySet<string> } | null>(null);
  const words = useMemo(() => {
    if (!wanted) return null;
    const needles = fold(wanted).split(/\s+/).filter(Boolean);
    return new Set(
      topics.filter((topic) => needles.every((needle) => fold(`${topic.title} ${topic.summary} ${topic.origin ?? ""}`).includes(needle))).map((topic) => topic.slug),
    );
  }, [topics, wanted]);
  useEffect(() => {
    if (wanted.length < 3 || !convex || !topics.length) return;
    let live = true;
    const timer = window.setTimeout(() => {
      convex
        .action(api.semantic.rankTexts, { query: wanted, texts: topics.map((topic) => `${topic.title}: ${topic.summary}`) })
        .then(({ scores }) => {
          if (live) setMeant({ query: wanted, slugs: meaningfulTexts(topics.map((topic) => topic.slug), scores) });
        })
        .catch(() => {
          if (live) setMeant({ query: wanted, slugs: new Set() });
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [convex, topics, wanted]);
  if (!words) return null;
  const byMeaning = meant?.query === wanted ? meant.slugs : null;
  return { words, byMeaning, waiting: wanted.length >= 3 && !byMeaning };
}

function NoteRow({
  topic,
  places,
  meaning,
  open,
  onToggle,
  change,
  onForget,
}: {
  topic: MemoryTopicEntry;
  places: SpectraProfile["places"];
  meaning: boolean;
  open: boolean;
  onToggle: () => void;
  change: MemoryChangeSaver;
  onForget: (topic: MemoryTopicEntry) => void;
}) {
  const load = topicLoad(topic);
  const ink = topic.source === "passport" ? "passport" : topic.source === "you" ? "you" : "spectra";
  const where = load === "place" ? places.find((place) => topic.placeIds?.includes(place.id))?.title : undefined;
  const from = ink === "passport" ? `From ${topic.origin || "another AI"}` : ink === "you" ? "Yours" : null;
  const meta = [where, from].filter(Boolean).join(", ");
  return (
    <li id={`note-${topic.slug}`} {...objectAttrs("memory", topic.slug)} className="passport-note" data-load={load} data-ink={ink} data-open={open || undefined}>
      <button type="button" className="passport-note-open" aria-expanded={open} onClick={onToggle}>
        <span aria-hidden className="passport-bullet" />
        <span className="passport-note-text">
          <span className="passport-note-title">{topic.title}</span>
          <span className="passport-note-summary">{topic.summary}</span>
          {meta || meaning ? <span className="passport-note-meta">{meaning ? (meta ? `${meta}, close in meaning` : "Close in meaning") : meta}</span> : null}
        </span>
      </button>
      <button type="button" className="passport-note-forget" aria-label={`Forget ${topic.title}`} title="Forget" onClick={() => onForget(topic)}>
        <Icon name="close" size={14} />
      </button>
      {open ? <NoteBody topic={topic} places={places} change={change} onForget={onForget} /> : null}
    </li>
  );
}

/** The two that are always read and belong to no topic. */
const OWN_FILES = [
  { file: "about", label: "About you" },
  { file: "preferences", label: "How you like help" },
] as const;

function OwnFileRow({ file, label, value, change }: { file: "about" | "preferences"; label: string; value: string; change: MemoryChangeSaver }) {
  const [open, setOpen] = useState(false);
  const lines = value.split("\n").map((line) => line.replace(/^[-*]\s+/, "").trim()).filter(Boolean);
  return (
    <li className="passport-note" data-load="always" data-ink="spectra" data-open={open || undefined}>
      <button type="button" className="passport-note-open" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
        <span aria-hidden className="passport-bullet" />
        <span className="passport-note-text">
          <span className="passport-note-title">{label}</span>
          <span className="passport-note-summary">{lines.join(" ")}</span>
        </span>
      </button>
      {/* Read again when it was changed elsewhere. */}
      {open ? <OwnFileBody key={value} file={file} label={label} value={value} change={change} /> : null}
    </li>
  );
}

export function PassportSpread({
  profile,
  head,
  openSlug,
  onToggleTopic,
  change,
  onForget,
  onTold,
  onAvatar,
}: {
  profile: SpectraProfile | null;
  head: MemoryHead | null;
  openSlug: string | null;
  onToggleTopic: (slug: string) => void;
  change: MemoryChangeSaver;
  onForget: (topic: MemoryTopicEntry) => void;
  /** Spectra filed what was told: the notes are read again. */
  onTold: () => void;
  onAvatar: (url?: string) => void;
}) {
  const me = profile?.me;
  const name = me?.name || "You";
  const places = profile?.places ?? [];
  const classes = places.filter((place) => place.isClass).map((place) => place.title);
  const weight = head ? alwaysLoadedChars(head) : 0;
  const share = Math.min(1, weight / MEMORY_ALWAYS_GUIDE_CHARS);
  const heavy = weight > MEMORY_ALWAYS_GUIDE_CHARS;
  // The finished works are remembered as a note of their own, and shown as works here.
  const topics = useMemo(() => (head?.topics ?? []).filter((topic) => topic.slug !== FINISHED_WORKS_SLUG), [head]);
  const own = OWN_FILES.map((entry) => ({ ...entry, value: withoutSourceTag(head?.[entry.file] ?? "") })).filter((entry) => entry.value.trim());
  const firstLine = own.find((entry) => entry.file === "about")?.value.split("\n").find((line) => line.trim())?.trim();
  const guilloche = useGuilloche();
  const lines = machineLines(name, me?.school, topics.length);
  const counts = {
    always: own.length + topics.filter((topic) => topicLoad(topic) === "always").length,
    passport: topics.filter((topic) => topic.source === "passport").length,
  };

  const works = usePassportWorks();
  const [leaf, setLeaf] = useState<"notes" | "works">("notes");
  const [query, setQuery] = useState("");
  const search = useNoteSearch(query, topics);
  const shown = search
    ? [
        ...topics.filter((topic) => search.words.has(topic.slug)),
        ...topics.filter((topic) => !search.words.has(topic.slug) && search.byMeaning?.has(topic.slug)),
      ]
    : topics;
  const groups = GROUPS.map((group) => ({ ...group, topics: shown.filter((topic) => topicLoad(topic) === group.load), own: group.load === "always" && !search ? own : [] })).filter((group) => group.topics.length + group.own.length);

  // The foil lines and the seal follow the pointer; written straight to the element, so moving draws nothing in React.
  const book = useRef<HTMLElement>(null);
  const light = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    book.current?.style.setProperty("--light-x", ((event.clientX - box.left) / box.width).toFixed(3));
    book.current?.style.setProperty("--light-y", ((event.clientY - box.top) / box.height).toFixed(3));
  };

  return (
    <section ref={book} className="passport" aria-label="Your passport">
      <div className="passport-page passport-page--identity" onPointerMove={light}>
        <span aria-hidden className="passport-foil" style={{ ["--guilloche" as string]: guilloche }} />
        <div className="passport-identity">
          <ProfilePhoto name={name} avatarUrl={me?.avatarUrl} onChanged={onAvatar} />
          <div className="passport-identity-text">
            <p className="passport-issuer">Spectra passport</p>
            <h2 className="passport-name">{name}</h2>
            {firstLine ? <p className="passport-about">{firstLine}</p> : null}
          </div>
          <Seal />
        </div>
        <dl className="passport-fields">
          <Field label="School" value={me?.school} />
          <Field label="Role" value={me?.role ? ROLE[me.role] ?? me.role : null} />
          <Field label="Language" value={languageName(me?.locale)} />
        </dl>
        {classes.length ? (
          <div className="passport-visas">
            <span className="passport-visas-label">Classes</span>
            <ul>
              {classes.map((title, index) => (
                <li key={title} className="passport-visa" style={{ ["--visa" as string]: `var(--passport-visa-${index % 4})` }}>
                  {title}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="passport-tally">
          <dl>
            <div>
              <dt>Notes</dt>
              <dd>{own.length + topics.length}</dd>
            </div>
            <div>
              <dt>Every message</dt>
              <dd>{counts.always}</dd>
            </div>
            <div>
              <dt>From another AI</dt>
              <dd>{counts.passport}</dd>
            </div>
            <div>
              <dt>Works finished</dt>
              <dd>{works?.finished ?? 0}</dd>
            </div>
          </dl>
          <span aria-hidden className="passport-ghost">
            {me?.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- the same picture as the photo, already cached
              <img src={me.avatarUrl} alt="" />
            ) : (
              name
                .split(/\s+/)
                .map((part) => part[0])
                .join("")
                .slice(0, 2)
                .toUpperCase()
            )}
          </span>
        </div>
        <div className="passport-mrz">
          <span aria-hidden className="passport-mrz-lines">
            <span>{lines[0]}</span>
            <span>{lines[1]}</span>
          </span>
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

      <div className="passport-page passport-page--notes">
        <div className="passport-notes-head">
          <div className="passport-leaves" role="tablist" aria-label="Your passport" onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const next = leaf === "notes" ? "works" : "notes";
              setLeaf(next);
              document.getElementById(`passport-leaf-${next}`)?.focus();
            }}>
            {LEAVES.map(({ id, label }) => (
              <button key={id} type="button" role="tab" id={`passport-leaf-${id}`} aria-selected={leaf === id} aria-controls="passport-leaf" tabIndex={leaf === id ? 0 : -1} onClick={() => setLeaf(id)}>
                {label}
              </button>
            ))}
          </div>
          {leaf === "notes" ? (
            <Button size="sm" variant="ghost" command="memory.remember" onClick={() => document.getElementById("passport-tell")?.focus()}>
              <Icon name="add" size={14} />
              Add a note
            </Button>
          ) : null}
        </div>
        <div className="passport-leaf" id="passport-leaf" role="tabpanel" aria-labelledby={`passport-leaf-${leaf}`} key={leaf}>
        {leaf === "works" ? <PassportWorks works={works} /> : <>
        {head?.enabled === false ? (
          <p className="passport-notes-empty">Memory is turned off in Settings, so Spectra isn’t keeping notes about you.</p>
        ) : (
          <TellSpectra onTold={onTold} />
        )}
        {topics.length ? (
          <label className="passport-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              value={query}
              placeholder="Search your notes, by word or meaning"
              aria-label="Search your notes"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && query) {
                  event.preventDefault();
                  setQuery("");
                }
              }}
            />
            {query ? (
              <button type="button" className="passport-search-clear" aria-label="Clear the search" onClick={() => setQuery("")}>
                <Icon name="close" size={13} />
              </button>
            ) : null}
          </label>
        ) : null}
        <p className="sr-only" aria-live="polite">
          {search ? `${shown.length} ${shown.length === 1 ? "note matches" : "notes match"}` : ""}
        </p>
        <div className="passport-notes">
          {groups.map((group) => (
            <section key={group.load} className="passport-group" aria-label={group.label}>
              <h4>
                {group.label}
                <span>{group.own.length + group.topics.length}</span>
              </h4>
              <ul>
                {group.own.map((entry) => (
                  <OwnFileRow key={entry.file} {...entry} change={change} />
                ))}
                {group.topics.map((topic) => (
                  <NoteRow
                    key={topic.slug}
                    topic={topic}
                    places={places}
                    meaning={Boolean(search && !search.words.has(topic.slug))}
                    open={openSlug === topic.slug}
                    onToggle={() => onToggleTopic(topic.slug)}
                    change={change}
                    onForget={onForget}
                  />
                ))}
              </ul>
            </section>
          ))}
          {!topics.length && !own.length ? (
            <p className="passport-notes-empty">
              No notes yet. Spectra writes them as it learns about you, or add one yourself: a goal, how a class works, something to come back to.
            </p>
          ) : search && !shown.length ? (
            <p className="passport-notes-empty">{search.waiting ? "Looking for notes close in meaning" : "No note matches. Try other words."}</p>
          ) : null}
        </div>
        <ul className="passport-legend" aria-label="Who wrote each note">
          <li data-ink="spectra">Spectra</li>
          <li data-ink="you">You</li>
          <li data-ink="passport">Another AI</li>
        </ul>
        </>}
        </div>
      </div>
    </section>
  );
}

/**
 * Tell Spectra something to remember in your own words: it is filed in the
 * background by your own AI (your subscription when you chose one, else
 * Spectra's), so it turns up here as notes without a conversation.
 */
function TellSpectra({ onTold }: { onTold: () => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [text]);
  useEffect(() => {
    if (state !== "sent") return;
    const timer = window.setTimeout(() => setState("idle"), 6000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const send = () => {
    const clean = text.trim();
    if (!clean || state === "sending") return;
    setState("sending");
    void tellSpectraMemory(clean)
      .then((result) => {
        setState(result.ok ? "sent" : "failed");
        if (!result.ok) return;
        setText("");
        onTold();
      })
      .catch(() => setState("failed"));
  };
  return (
    <form
      className="passport-tell"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        ref={field}
        id="passport-tell"
        rows={1}
        value={text}
        aria-label="Tell Spectra something to remember"
        placeholder="Tell Spectra something to remember: a goal, how a class works, a deadline"
        onChange={(event) => {
          setText(event.target.value);
          if (state !== "sending") setState("idle");
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
      <button type="submit" className="passport-tell-send" aria-label="Remember this" disabled={!text.trim() || state === "sending"}>
        <Icon name={state === "sending" ? "syncing" : "send"} size={14} className={state === "sending" ? "animate-spin" : undefined} />
      </button>
      <p className="passport-tell-status" aria-live="polite">
        {state === "sending" ? "Filing it in your notes" : state === "sent" ? "Saved to your notes." : state === "failed" ? "That couldn't be saved. Try again." : ""}
      </p>
    </form>
  );
}
