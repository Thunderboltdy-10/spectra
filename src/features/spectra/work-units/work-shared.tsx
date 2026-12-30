"use client";

import { useEffect } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Icon } from "@/components/icons";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { formatRelativeTime } from "../components/spectra-view-model";
import { useAuthedArgs } from "../data/use-authed-args";
import { useQuery } from "../data/use-kept-query";
import { KeptForNow } from "../places/bring-online";
import { PlaceHere } from "../places/place-here";
import { PlacePeople } from "../places/place-people";
import { openFromWork } from "./open-work";
import { workFailure, type WorkUnitRead } from "./work-unit-model";

/*
 * What a work's page adds once it is shared (docs/product/WORK.md, "Shared"):
 * who is in it, what the others did since the person last looked, and what is
 * still only theirs in it. Nobody's chat is ever part of this.
 */

type Change = NonNullable<FunctionReturnType<typeof api.sharedPlaces.others>>["changes"][number];
const SHOWN = 6;

export function WorkPeople({ unit, onLeft }: { unit: WorkUnitRead; onLeft?: () => void }) {
  if (!unit.shared) return null;
  return (
    <>
      <PlacePeople type="work" id={String(unit.workUnitId)} name={unit.title} people={unit.shared.people} mine={unit.shared.mine} onLeft={onLeft} />
      <PlaceHere type="work" id={String(unit.workUnitId)} />
      <KeptForNow type="work" id={String(unit.workUnitId)} />
    </>
  );
}

/** One change, in the words anyone in the work would use. */
export function saidOfChange({ kind, text, title }: Pick<Change, "kind" | "text" | "title">) {
  const named = text ? `: ${text}` : "";
  switch (kind) {
    case "set_title": return text ? `named it ${text}` : "changed its name";
    case "set_goal": return `changed what finished looks like${named}`;
    case "set_next_step": return `set the next step${named}`;
    case "choose_option": return `chose what comes next${named}`;
    case "set_due": return text ? "changed when it is due" : "took its due day off";
    case "set_status": return text === "completed" ? "marked it complete" : "took it up again";
    case "add_links": return title ? `added ${title}` : "added an artifact";
    case "remove_links": return title ? `took out ${title}` : "took out an artifact";
    case "set_role": return title ? `changed what ${title} is for` : "changed what an artifact is for";
    case "record_decision": return `decided${named}`;
    case "forget_decision": return `took back a decision${named}`;
    case "resolve_question": return `settled${named}`;
    case "put_back": return "undid the last change";
    default: return "changed what is known about it";
  }
}

/** What the others did, newest first. New ones carry a dot until the page has been looked at. */
export function OthersDid({ unit }: { unit: WorkUnitRead }) {
  const id = String(unit.workUnitId);
  const read = useQuery(api.sharedPlaces.others, useAuthedArgs(unit.shared ? { workUnitId: id } : "skip"));
  const seen = useMutation(api.sharedPlaces.seen);
  const changes = read?.changes.filter((change) => !change.mine).slice(0, SHOWN) ?? [];
  const fresh = read?.fresh ?? 0;
  useEffect(() => {
    if (!fresh) return;
    // Seen once it has been on screen a while; the dots stay until they leave the page.
    const timer = window.setTimeout(() => document.visibilityState === "visible" && void seen({ workUnitId: id as Id<"workUnits"> }).catch(() => undefined), 6_000);
    return () => window.clearTimeout(timer);
  }, [fresh, id, seen]);
  if (!changes.length) return null;
  return (
    <section className="work-page-group" aria-labelledby={`others-${id}`} data-place-part="others">
      <h2 id={`others-${id}`}>What the others did</h2>
      <ul className="work-others">
        {changes.map((change) => (
          <li key={change.id}>
            {change.fresh ? <span className="work-others-new" title="New since you last looked" aria-label="New" role="img" /> : null}
            <span className="min-w-0">
              <b>{change.byAi ? `${change.who.name}'s AI` : change.who.name}</b>{" "}
              {change.artifactId ? (
                <button type="button" className="text-left hover:underline" onClick={() => openFromWork(id, String(change.artifactId))}>
                  {saidOfChange(change)}
                </button>
              ) : (
                saidOfChange(change)
              )}
            </span>
            <time dateTime={new Date(change.at).toISOString()}>{formatRelativeTime(change.at)}</time>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Shares something of theirs with everyone in the work, or keeps it to them. */
export function useKeepPrivate(unit: WorkUnitRead) {
  const setPrivate = useMutation(api.workUnits.setLinkPrivate);
  const change = (link: WorkUnitRead["links"][number], kept: boolean) => setPrivate({ workUnitId: unit.workUnitId, artifactId: link.artifactId, private: kept });
  return (link: WorkUnitRead["links"][number], kept: boolean) =>
    change(link, kept).then(
      () => void toast.success(kept ? `Only you can see ${link.title} now.` : `Everyone in ${unit.title} can open ${link.title} now.`, { action: { label: "Undo", onClick: () => void change(link, !kept).catch(() => undefined) } }),
      (error) => void toast.error(workFailure(error, kept ? "The others can still open it." : "It is still only yours.")),
    );
}

/** Under an artifact in a shared work: that it is only theirs, with the press that shares it, or who put it there. */
export function OnlyYou({ unit, link }: { unit: WorkUnitRead; link: WorkUnitRead["links"][number] }) {
  const keepPrivate = useKeepPrivate(unit);
  if (!unit.shared) return null;
  if (!link.private) return link.by && !link.mine ? <span className="work-page-only">From {link.by}</span> : null;
  return (
    <span className="work-page-only">
      <Icon name="locked" size={12} />
      Only you
      <button type="button" onClick={() => void keepPrivate(link, false)}>
        Share it here
      </button>
    </span>
  );
}
