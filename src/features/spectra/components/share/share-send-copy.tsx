"use client";

import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Check, Loader2, RefreshCw, Search, Send, Undo2, Users, X } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { useQuery } from "../../data/use-kept-query";
import { useAuthedArgs } from "../../data/use-authed-args";
import type { SpectraSchoolMember } from "../../data/api";
import { workspaceInk } from "../../organization/node-identity";
import { errorWords, initials, personHue } from "../../sharing/sharing-words";
import { listTime } from "../../mail/when-words";
import { ROLE, useMemberSearch } from "./share-invite";

/*
 * Send a copy (11-sharing.md): the artifact as it is now, to people and to
 * the classes and groups the person is in. They read it in Shared with me
 * and make it theirs when they edit it. Below, what was already sent, with
 * Send the new version and Unsend.
 */

type Place = { workspaceId: Id<"spectraWorkspaces">; title: string; color?: string; people: number; leader: boolean };
const MESSAGE_LIMIT = 500;

/** One artifact, or several to the same people at once. */
export function ShareSendCopy({ artifactIds, beforeShare }: { artifactIds: readonly string[]; beforeShare?: () => Promise<void> }) {
  const only = artifactIds.length === 1 ? artifactIds[0]! : null;
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<SpectraSchoolMember[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [message, setMessage] = useState("");
  const [active, setActive] = useState(0);
  const [sending, setSending] = useState(false);
  const [justSent, setJustSent] = useState<string | null>(null);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const { members, searching } = useMemberSearch(query);
  const targets = useQuery(api.sentCopies.targets, useAuthedArgs({})) as Place[] | undefined;
  const sent = useQuery(api.sentCopies.sentOf, useAuthedArgs(only ? { artifactId: only as Id<"spectraArtifacts"> } : "skip"));
  const send = useMutation(api.sentCopies.send);

  const chosen = new Set(people.map((person) => person.accountId));
  const placeChosen = new Set(places.map((place) => place.workspaceId as string));
  const needle = query.trim().toLowerCase();
  const showing = needle.length >= 2;
  // Classes match by name too, so "phys" finds Physics as readily as a person.
  const placeResults = showing ? (targets ?? []).filter((place) => !placeChosen.has(place.workspaceId) && place.title.toLowerCase().includes(needle)) : [];
  const peopleResults = members.filter((member) => !chosen.has(member.accountId));
  const results: Array<{ kind: "place"; place: Place } | { kind: "person"; person: SpectraSchoolMember }> = [
    ...placeResults.map((place) => ({ kind: "place" as const, place })),
    ...peopleResults.map((person) => ({ kind: "person" as const, person })),
  ];
  const count = people.length + places.length;
  const label =
    count === 0
      ? "Send"
      : count === 1
        ? `Send to ${people[0]?.name.split(" ")[0] ?? places[0]!.title}`
        : `Send to ${count}`;

  const pick = (result: (typeof results)[number]) => {
    if (result.kind === "place") setPlaces((current) => [...current, result.place]);
    else setPeople((current) => [...current, result.person]);
    setQuery("");
    setActive(0);
    input.current?.focus();
  };
  const togglePlace = (place: Place) =>
    setPlaces((current) => (current.some((item) => item.workspaceId === place.workspaceId) ? current.filter((item) => item.workspaceId !== place.workspaceId) : [...current, place]));

  const submit = async () => {
    if (!count || sending) return;
    setSending(true);
    try {
      await beforeShare?.();
      const failed: unknown[] = [];
      for (const artifactId of artifactIds)
        await send({
          artifactId: artifactId as Id<"spectraArtifacts">,
          people: people.map((person) => person.accountId as Id<"accounts">),
          workspaceIds: places.map((place) => place.workspaceId),
          ...(message.trim() ? { message: message.trim() } : {}),
        }).catch((error: unknown) => void failed.push(error));
      if (failed.length === artifactIds.length) throw failed[0];
      if (failed.length) toast.warning(`${artifactIds.length - failed.length} sent. ${failed.length} not sent: ${errorWords(failed[0])}`);
      setJustSent(label.replace(/^Send/, "Sent"));
      window.setTimeout(() => setJustSent(null), 1600);
      setPeople([]);
      setPlaces([]);
      setMessage("");
    } catch (error) {
      toast.error(errorWords(error));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!results.length) return;
      event.preventDefault();
      setActive((at) => (at + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const result = results[active];
      if (result) pick(result);
      else if (!query && count) void submit();
    } else if (event.key === "Backspace" && !query) {
      if (people.length) setPeople((current) => current.slice(0, -1));
      else if (places.length) setPlaces((current) => current.slice(0, -1));
    } else if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
  };

  return (
    <section className="send-copy" aria-label="Send a copy">
      <div className="share-invite-field">
        <Search className="size-4 shrink-0" aria-hidden />
        {places.map((place) => (
          <span key={place.workspaceId} className="share-invite-person send-copy-place" style={{ "--place-ink": workspaceInk(place.color) } as CSSProperties}>
            <Users className="size-3" aria-hidden />
            {place.title}
            <button type="button" aria-label={`Remove ${place.title}`} onClick={() => togglePlace(place)}>
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        {people.map((person) => (
          <span key={person.accountId} className="share-invite-person">
            {person.name}
            <button type="button" aria-label={`Remove ${person.name}`} onClick={() => setPeople((current) => current.filter((item) => item !== person))}>
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-label="Send to people or a class"
          aria-expanded={showing}
          aria-controls={listId}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={count ? "Add someone else" : "A name, an email or a class"}
        />
        {searching ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : null}
      </div>

      {showing ? (
        <ul id={listId} role="listbox" aria-label="People and classes" className="share-invite-results">
          {results.map((result, index) => (
            <li
              key={result.kind === "place" ? result.place.workspaceId : result.person.accountId}
              role="option"
              aria-selected={index === active}
              data-active={index === active || undefined}
              onPointerDown={(event) => event.preventDefault()}
              onPointerEnter={() => setActive(index)}
              onClick={() => pick(result)}
            >
              {result.kind === "place" ? (
                <>
                  <span className="share-invite-name">{result.place.title}</span>
                  <span className="share-invite-meta">{peopleWords(result.place.people)}</span>
                </>
              ) : (
                <>
                  <span className="share-invite-name">{result.person.name}</span>
                  <span className="share-invite-meta">{`${ROLE[result.person.role]}, ${result.person.email}`}</span>
                </>
              )}
            </li>
          ))}
          {!searching && results.length === 0 ? (
            <li className="share-invite-empty" role="presentation">
              No one in your school matches “{query.trim()}”.
            </li>
          ) : null}
        </ul>
      ) : targets?.length ? (
        // The classes and groups the person is in, one press away.
        <div className="send-copy-places" role="group" aria-label="Your classes and groups">
          {targets.slice(0, 8).map((place) => (
            <button
              key={place.workspaceId}
              type="button"
              className="send-copy-chip"
              aria-pressed={placeChosen.has(place.workspaceId)}
              style={{ "--place-ink": workspaceInk(place.color) } as CSSProperties}
              onClick={() => togglePlace(place)}
            >
              <span aria-hidden className="send-copy-chip-dot" />
              {place.title}
              <span className="send-copy-chip-count">{place.people}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="send-copy-foot" data-ready={count > 0 || undefined}>
        <input
          aria-label="A message with it"
          value={message}
          maxLength={MESSAGE_LIMIT}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Add a message, if it helps"
        />
        <Button variant="primary" size="md" disabled={!count || sending} onClick={() => void submit()} className="send-copy-go" data-sent={justSent ? "" : undefined}>
          {sending ? <Loader2 className="size-3.5 animate-spin" /> : justSent ? <Check className="size-3.5" /> : <Send className="size-3.5" />}
          {justSent ?? label}
        </Button>
      </div>
      <p className="share-quiet send-copy-note">{only ? "They get it as it is now. Your later changes stay yours until you send the new version." : "They get them as they are now. Your later changes stay yours."}</p>

      <SentList sent={sent} />
    </section>
  );
}

function peopleWords(count: number) {
  return count === 1 ? "1 person" : `${count} people`;
}

type Sent = FunctionReturnType<typeof api.sentCopies.sentOf>;

function SentList({ sent }: { sent: Sent | undefined | null }) {
  const sendNewVersion = useMutation(api.sentCopies.sendNewVersion);
  const unsend = useMutation(api.sentCopies.unsend);
  const [busy, setBusy] = useState<string | null>(null);
  if (!sent?.length) return null;
  const run = async (key: string, work: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await work();
      toast.success(done);
    } catch (error) {
      toast.error(errorWords(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="share-section" aria-labelledby="send-copy-sent">
      <h3 id="send-copy-sent" className="share-section-title">
        Sent
      </h3>
      <ul className="send-copy-sent">
        {sent.map((row) => {
          const names = row.people.map((person) => person.name.split(" ")[0]);
          const to = row.to ?? (row.recipientCount > names.length ? `${names.join(", ")} and ${row.recipientCount - names.length} more` : names.join(", "));
          return (
            <li key={row.sentCopyId} className="send-copy-sent-row">
              <span className="send-copy-faces" aria-hidden>
                {row.to ? (
                  <span className="send-copy-face is-place">
                    <Users className="size-3" />
                  </span>
                ) : (
                  row.people.slice(0, 3).map((person) => (
                    <span key={person.accountId} className="send-copy-face" style={{ "--face-hue": personHue(person.accountId) } as CSSProperties}>
                      {initials(person.name)}
                    </span>
                  ))
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="share-person-name">{to}</span>
                <span className="share-person-meta">
                  {listTime(row.sentAt)}
                  {row.version > 1 ? `, version ${row.version}` : ""}
                </span>
              </span>
              {row.changed ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => void run(`new:${row.sentCopyId}`, () => sendNewVersion({ sentCopyId: row.sentCopyId }), "Sent the new version.")}
                >
                  {busy === `new:${row.sentCopyId}` ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                  Send the new version
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={() => void run(`unsend:${row.sentCopyId}`, () => unsend({ sentCopyId: row.sentCopyId }), "Unsent. Copies already made stay with their people.")}
              >
                {busy === `unsend:${row.sentCopyId}` ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />}
                Unsend
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
