"use client";

import { useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { openShare } from "../components/share/share-anywhere";
import { initials, personHue } from "../sharing/sharing-words";
import { usePlaceActions, type PlacePerson } from "./use-places";

const FACES = 4;
const listed = (names: readonly string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);

/*
 * Who is in a shared folder or work: their faces, and a press for their names.
 * Its owner changes who is in it from there; anyone else can leave.
 */
export function PlacePeople({ type, id, name, people, mine, onLeft }: { type: "folder" | "work"; id: string; name: string; people: readonly PlacePerson[]; mine: boolean; onLeft?: () => void }) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { leave } = usePlaceActions();
  const others = people.filter((person) => !person.me);
  const owner = people.find((person) => person.owner);
  if (!people.length) return null;
  const said = mine ? `Shared with ${listed(others.map((person) => person.name))}` : `${owner?.name ?? "Someone"} shares this with you${others.length > 1 ? ` and ${others.length - 1} more` : ""}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="place-people">
          <span className="place-faces" aria-hidden>
            {(mine ? others : people).slice(0, FACES).map((person) => (
              <Face key={person.accountId} person={person} />
            ))}
          </span>
          <span className="min-w-0 truncate">{said}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent sheet align="start" sideOffset={6} className="place-people-list" aria-label={`Who is in ${name}`}>
        <ul>
          {people.map((person) => (
            <li key={person.accountId}>
              <Face person={person} />
              <span className="min-w-0 flex-1 truncate">{person.me ? "You" : person.name}</span>
              <span className="place-people-level">{person.owner ? "Owner" : person.level === "modify" ? "Can edit" : "Can view"}</span>
            </li>
          ))}
        </ul>
        {mine ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setOpen(false);
              openShare({ resourceType: type, resourceId: id, title: name });
            }}
          >
            Change who is in it
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            disabled={leaving}
            onClick={() => {
              setLeaving(true);
              void leave(type, { id, name }).then((left) => {
                setLeaving(false);
                if (!left) return;
                setOpen(false);
                onLeft?.();
              });
            }}
          >
            {type === "work" ? "Leave this work" : "Leave this folder"}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Face({ person }: { person: PlacePerson }) {
  return (
    <span className="place-face" style={{ "--face-hue": personHue(person.accountId) } as CSSProperties}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small picture from the account, with letters under it */}
      {person.avatarUrl ? <img src={person.avatarUrl} alt="" referrerPolicy="no-referrer" onError={(event) => (event.currentTarget.hidden = true)} /> : null}
      {initials(person.name)}
    </span>
  );
}
