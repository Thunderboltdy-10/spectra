"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Check, X } from "@/components/icons/glyph-icons";
import { SearchField } from "@/components/ui/search-field";
import { cn } from "@/lib/utils";
import { formatCompact, SelectField } from "./shared";

/*
 * Choosing people from the ones there are: search, filter, and tick, one
 * group (a school) at a time or a whole group at once. Those chosen stay
 * listed above, each with its own way out.
 */

export type PickablePerson = { id: string; name: string; email?: string; role?: string; group?: string; groupName?: string };
export type PeopleFilter = { id: string; label: string; options: ReadonlyArray<{ value: string; label: string; match: (person: PickablePerson) => boolean }> };

const ROWS = 80;

export function PeoplePicker({
  people,
  value,
  onChange,
  filters = [],
  loading,
  emptyWords = "Nobody to choose yet.",
  limit,
  trailing,
}: {
  people: readonly PickablePerson[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  filters?: readonly PeopleFilter[];
  loading?: boolean;
  emptyWords?: string;
  limit?: number;
  trailing?: (person: PickablePerson) => ReactNode;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Record<string, string>>({});
  const [rows, setRows] = useState(ROWS);
  const chosen = useMemo(() => new Set(value), [value]);
  const byId = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const needle = search.trim().toLowerCase();
  const list = useMemo(
    () =>
      people
        .filter(
          (person) =>
            (!needle || `${person.name}\n${person.email ?? ""}\n${person.groupName ?? ""}`.toLowerCase().includes(needle)) &&
            filters.every((item) => {
              const option = item.options.find((entry) => entry.value === (filter[item.id] ?? "all"));
              return !option || option.match(person);
            }),
        )
        .sort((left, right) => (left.groupName ?? "").localeCompare(right.groupName ?? "") || left.name.localeCompare(right.name)),
    [filter, filters, needle, people],
  );
  const groups = useMemo(() => {
    const made: Array<{ id: string; name: string; people: PickablePerson[] }> = [];
    for (const person of list) {
      const last = made.at(-1);
      if (last && last.id === (person.group ?? "")) last.people.push(person);
      else made.push({ id: person.group ?? "", name: person.groupName ?? "", people: [person] });
    }
    return made;
  }, [list]);

  const set = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange([...next].slice(0, limit ?? Infinity));
  };

  if (loading) return <p className="people-picker-empty" role="status">Reading the people</p>;
  let shown = 0;
  return (
    <div className="people-picker">
      {value.length ? (
        <div className="people-picker-chosen">
          {value.slice(0, 12).map((id) => (
            <button key={id} type="button" aria-label={`Remove ${byId.get(id)?.name ?? "this person"}`} onClick={() => set([id], false)}>
              {byId.get(id)?.name ?? "Someone"}
              <X size={12} aria-hidden />
            </button>
          ))}
          {value.length > 12 ? <span>and {formatCompact(value.length - 12)} more</span> : null}
          {value.length > 1 ? (
            <button type="button" className="admin-link" onClick={() => onChange([])}>
              Clear
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="people-picker-tools">
        <SearchField value={search} onChange={setSearch} label="Find a person" placeholder="Find a person" className="w-full" />
        {filters.map((item) => (
          <SelectField
            key={item.id}
            ariaLabel={item.label}
            value={filter[item.id] ?? "all"}
            onChange={(next) => setFilter((current) => ({ ...current, [item.id]: next }))}
            options={item.options.map((option) => ({ value: option.value, label: option.label }))}
          />
        ))}
      </div>
      <div
        className="people-picker-list"
        onScroll={(event) => {
          const box = event.currentTarget;
          if (box.scrollTop + box.clientHeight > box.scrollHeight - 200 && rows < list.length) setRows((count) => count + ROWS);
        }}
      >
        {list.length ? (
          groups.map((group) => {
            if (shown >= rows) return null;
            const ids = group.people.map((person) => person.id);
            const on = ids.every((id) => chosen.has(id));
            const visible = group.people.slice(0, rows - shown);
            shown += visible.length;
            return (
              <div key={group.id} role="group" aria-label={group.name || "People"}>
                <div className="people-picker-group">
                  <strong>{group.name || formatCompact(group.people.length) + (group.people.length === 1 ? " person" : " people")}</strong>
                  <button type="button" className="admin-link" onClick={() => set(ids, !on)}>
                    {on ? "None" : `All ${formatCompact(ids.length)}`}
                  </button>
                </div>
                {visible.map((person) => {
                  const ticked = chosen.has(person.id);
                  return (
                    <button key={person.id} type="button" role="checkbox" aria-checked={ticked} className="people-picker-row" onClick={() => set([person.id], !ticked)}>
                      <span className={cn("people-picker-tick")} aria-hidden>
                        {ticked ? <Check size={12} /> : null}
                      </span>
                      <span className="people-picker-name">
                        <span>{person.name}</span>
                        <small>{[person.role, person.email].filter(Boolean).join(", ")}</small>
                      </span>
                      {trailing?.(person)}
                    </button>
                  );
                })}
              </div>
            );
          })
        ) : (
          <p className="people-picker-empty">{people.length ? "Nobody matches that." : emptyWords}</p>
        )}
      </div>
    </div>
  );
}
