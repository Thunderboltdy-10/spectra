"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { SearchField } from "@/components/ui/search-field";
import { SelectField } from "@/components/ui/select";
import { reordered, useDragReorder } from "@/components/ui/use-drag-reorder";
import { formatTimeOfDay, todayKey } from "@/components/ui/when";
import { DayField, TimeField } from "@/components/ui/when-fields";
import { cn } from "@/lib/utils";
import type { PartAnswer, PickedThing, QuestionChoice, QuestionPart } from "../../../../shared/questions";
import { InlineEmphasis } from "../components/inline-emphasis";
import { SpectraRichContent } from "../components/conversation-part";
import { ContainerRows } from "../devices/place-in-menu";
import { openWorkInSide } from "../components/side-open";
import { CONTAINERS, FoundPlaces, walkChoices } from "../organization/move-to-picker";
import { useTreeSearch, type TreeNode } from "../organization/tree-client";
import { ArtifactFinder, type FoundArtifact } from "../semantic/artifact-finder";
import { useDayPlan } from "./day-plan";
import { canPoint, startPointing } from "./pointing";
import { QuestionGlyph } from "./question-item";

/*
 * One control for each kind of question (shared/questions.ts). Each takes its
 * part and what is answered so far, and says what the answer has become. None
 * sends anything: the form around them does.
 */

export type PartProps = {
  part: QuestionPart;
  answer: PartAnswer;
  busy: boolean;
  /** In a short form, where there is less room. */
  inForm?: boolean;
  onChange: (answer: Omit<PartAnswer, "id">) => void;
  /** Answers at once with this (a double press on an option). */
  onSend?: (answer: Omit<PartAnswer, "id">) => void;
};

const NOWHERE: ReadonlySet<string> = new Set();

function OptionWords({ option }: { option: QuestionChoice }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="spectra-answer-label">
        <InlineEmphasis text={option.label} />
      </span>
      {option.description ? <span className="spectra-answer-description">{option.description}</span> : null}
    </span>
  );
}

/** One or several of a few, as rows to press. */
function Choices({ part, answer, busy, inForm, onChange, onSend }: PartProps) {
  const several = part.kind === "several";
  const keys = answer.keys ?? [];
  return (
    <div role={several ? "group" : "radiogroup"} aria-label={inForm ? part.prompt : "Answers"} className={cn("spectra-answer-options", inForm && "spectra-answer-options--form")}>
      {(part.options ?? []).map((option) => {
        const on = keys.includes(option.key);
        return (
          <button
            key={option.key}
            type="button"
            role={several ? "checkbox" : "radio"}
            aria-checked={on}
            disabled={busy}
            data-on={on || undefined}
            onClick={() => onChange({ ...answer, keys: several ? (on ? keys.filter((key) => key !== option.key) : [...keys, option.key]) : on ? [] : [option.key] })}
            onDoubleClick={several || !onSend ? undefined : () => onSend({ keys: [option.key] })}
            className="spectra-answer-option"
          >
            <span aria-hidden className="spectra-answer-mark" data-several={several || undefined}>
              {several && on ? <Icon name="check" size={10} /> : null}
            </span>
            <QuestionGlyph option={option} />
            <OptionWords option={option} />
          </button>
        );
      })}
    </div>
  );
}

/** One of a long list. */
function FromList({ part, answer, busy, onChange }: PartProps) {
  return (
    <SelectField
      triggerClassName="spectra-answer-select"
      ariaLabel={part.prompt}
      placeholder="Choose one"
      value={answer.keys?.[0] ?? ""}
      disabled={busy}
      onChange={(key) => onChange({ ...answer, keys: key ? [key] : [] })}
      options={(part.options ?? []).map((option) => ({ value: option.key, label: option.label }))}
    />
  );
}

function OwnWords({ part, answer, busy, onChange }: PartProps) {
  return (
    <textarea
      rows={2}
      className="spectra-answer-words"
      aria-label={part.prompt}
      placeholder="Write your answer"
      value={answer.text ?? ""}
      disabled={busy}
      onChange={(event) => onChange({ ...answer, text: event.target.value })}
    />
  );
}

/** What has been picked so far, each with a way to take it back. */
function Picked({ items, busy, onRemove }: { items: readonly PickedThing[]; busy: boolean; onRemove: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="spectra-answer-files spectra-answer-picked" aria-label="Picked">
      {items.map((item) => (
        <li key={item.id}>
          <span className="min-w-0 truncate">{item.title}</span>
          <button type="button" disabled={busy} aria-label={`Remove ${item.title}`} onClick={() => onRemove(item.id)}>
            <Icon name="close" size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Artifacts({ part, answer, busy, onChange }: PartProps) {
  const items = answer.items ?? [];
  const thing = ({ id, title, typeKey }: FoundArtifact): PickedThing => ({ type: typeKey ?? "artifact", id, title });
  const pick = (artifact: FoundArtifact) => {
    const had = items.some((item) => item.id === artifact.id);
    const rest = items.filter((item) => item.id !== artifact.id);
    onChange({ ...answer, items: had ? rest : part.several ? [...rest, thing(artifact)] : [thing(artifact)] });
  };
  return (
    <div className="spectra-answer-find">
      <Picked items={items} busy={busy} onRemove={(id) => onChange({ ...answer, items: items.filter((item) => item.id !== id) })} />
      <ArtifactFinder
        quiet
        label="Search by name or what it is about"
        about={part.about}
        picked={new Set(items.map((item) => item.id))}
        onPick={pick}
        onPickAll={part.several ? (found) => onChange({ ...answer, items: [...items, ...found.filter(({ id }) => !items.some((item) => item.id === id)).map(thing)] }) : undefined}
      />
    </div>
  );
}

function Place({ answer, busy, onChange }: PartProps) {
  const [term, setTerm] = useState("");
  const found = useTreeSearch(term, CONTAINERS);
  const items = answer.items ?? [];
  const choose = (node: TreeNode) => {
    setTerm("");
    onChange({ ...answer, items: [{ type: node.kind, id: node.nodeId, title: node.name }] });
  };
  if (items.length) return <Picked items={items} busy={busy} onRemove={() => onChange({ ...answer, items: [] })} />;
  return (
    <div className="spectra-answer-find">
      <SearchField value={term} onChange={setTerm} label="Find a space or folder" />
      <div role="menu" aria-label="Spaces and folders" className="place-in-list" onKeyDown={walkChoices}>
        {!found.active ? (
          <ContainerRows parentId={null} depth={0} skip={NOWHERE} onChoose={choose} />
        ) : found.results?.length ? (
          <FoundPlaces nodes={found.results} onChoose={choose} />
        ) : (
          <p className="px-2 py-1.5 text-caption text-[var(--text-secondary)]">{found.status === "LoadingFirstPage" ? "Looking" : "No space or folder with that name."}</p>
        )}
      </div>
    </div>
  );
}

/** A day, and a time in it, with what the calendar already holds there. */
function When({ part, answer, onChange }: PartProps) {
  const planned = useDayPlan(answer.day, answer.time, part.minutes);
  const clashes = planned?.filter((item) => item.clashes) ?? [];
  return (
    <div className="spectra-answer-when">
      <div className="spectra-answer-when-fields">
        <DayField label={part.prompt} value={answer.day ?? ""} min={todayKey()} onChange={(day) => onChange({ ...answer, day })} />
        {part.time ? <TimeField label="Time" value={answer.time ?? ""} stepMinutes={15} onChange={(time) => onChange({ ...answer, time: time || undefined })} /> : null}
      </div>
      {planned ? (
        <div className="spectra-answer-day" aria-live="polite">
          <p data-clash={clashes.length > 0 || undefined}>
            {clashes.length ? `Clashes with ${clashes.map((item) => item.title).join(", ")}` : answer.time ? "Free at that time" : planned.length ? "Already on that day" : "Nothing else that day"}
          </p>
          {planned.length ? (
            <ul>
              {planned.map((item) => (
                <li key={item.id} data-clash={item.clashes || undefined}>
                  <span>{formatTimeOfDay(item.from)}</span>
                  <span className="min-w-0 truncate">{item.title}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Amount({ part, answer, busy, onChange }: PartProps) {
  const min = part.min ?? 0;
  const max = part.max ?? 100;
  const value = answer.amount ?? part.start ?? min;
  return (
    <div className="spectra-answer-amount">
      <output>
        {value}
        {part.unit ? <span> {part.unit}</span> : null}
      </output>
      <input
        type="range"
        min={min}
        max={max}
        step={part.step ?? 1}
        value={value}
        disabled={busy}
        aria-label={part.prompt}
        aria-valuetext={part.unit ? `${value} ${part.unit}` : undefined}
        onChange={(event) => onChange({ ...answer, amount: Number(event.target.value) })}
      />
      <div aria-hidden className="spectra-answer-ends">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}

function Order({ part, answer, busy, onChange }: PartProps) {
  const options = part.options ?? [];
  const keys = answer.keys?.length === options.length ? answer.keys : options.map((option) => option.key);
  const set = (next: string[]) => onChange({ ...answer, keys: next });
  const drag = useDragReorder({ ids: keys, onReorder: set, disabled: busy, attribute: "data-order-option" });
  return (
    <ol ref={(node) => void (drag.containerRef.current = node)} className="spectra-answer-options" aria-label={part.prompt}>
      {drag.order.map((key, index) => {
        const option = options.find((candidate) => candidate.key === key);
        if (!option) return null;
        return (
          <li key={key} {...drag.itemProps(key)} className="spectra-answer-option spectra-answer-order">
            <span className="spectra-answer-place">{index + 1}</span>
            <QuestionGlyph option={option} />
            <OptionWords option={option} />
            <span className="spectra-answer-moves" onPointerDown={(event) => event.stopPropagation()}>
              <button type="button" aria-label={`Move ${option.label} up`} disabled={busy || index === 0} onClick={() => set(reordered(keys, key, index - 1))}>
                <Icon name="chevronDown" size={14} className="rotate-180" />
              </button>
              <button type="button" aria-label={`Move ${option.label} down`} disabled={busy || index === keys.length - 1} onClick={() => set(reordered(keys, key, index + 1))}>
                <Icon name="chevronDown" size={14} />
              </button>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Real versions beside each other, one of them pressed. */
function Compare({ part, answer, busy, onChange }: PartProps) {
  const picked = answer.keys?.[0];
  return (
    <div role="radiogroup" aria-label={part.prompt} className="spectra-answer-compare">
      {(part.options ?? []).map((option) => {
        const on = option.key === picked;
        return (
          <article key={option.key} data-on={on || undefined} className="spectra-answer-version">
            <button type="button" role="radio" aria-checked={on} disabled={busy} onClick={() => onChange({ ...answer, keys: on ? [] : [option.key] })}>
              <span aria-hidden className="spectra-answer-mark" />
              <QuestionGlyph option={option} />
              <OptionWords option={option} />
            </button>
            {option.body ? (
              <div className="spectra-answer-body spectra-thin-scrollbar" tabIndex={0} aria-label={option.label}>
                <SpectraRichContent content={option.body} />
              </div>
            ) : option.item ? (
              <button type="button" className="spectra-answer-press self-start" onClick={() => openWorkInSide(option.item!.id)}>
                Open
              </button>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

function PointAt({ answer, busy, onChange }: PartProps) {
  const [pointing, setPointing] = useState(false);
  const [nothing, setNothing] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const picked = answer.items?.[0];
  const begin = () => {
    if (!canPoint()) return setNothing(true);
    setNothing(false);
    setPointing(true);
    stop.current = startPointing((part) => {
      stop.current = null;
      setPointing(false);
      if (part) onChange({ ...answer, items: [part] });
    });
  };
  return (
    <div className="spectra-answer-point">
      {picked ? (
        <blockquote>
          {picked.words ? <p className="line-clamp-3">{picked.words}</p> : null}
          <footer>{picked.title}</footer>
        </blockquote>
      ) : null}
      <button type="button" className="spectra-answer-option" disabled={busy || pointing} onClick={begin}>
        <span aria-hidden className="spectra-answer-mark" />
        <span className="spectra-answer-label">{pointing ? "Press the part you mean" : picked ? "Point at another part" : "Point at it"}</span>
      </button>
      {nothing ? <p className="text-caption text-[var(--text-secondary)]">Open the artifact first, then point at the part.</p> : null}
    </div>
  );
}

const CONTROLS: Partial<Record<QuestionPart["kind"], (props: PartProps) => React.ReactNode>> = {
  choice: Choices,
  several: Choices,
  list: FromList,
  text: OwnWords,
  artifacts: Artifacts,
  place: Place,
  when: When,
  amount: Amount,
  order: Order,
  compare: Compare,
  point: PointAt,
};

export function QuestionControl(props: PartProps) {
  const Control = CONTROLS[props.part.kind];
  return Control ? <Control {...props} /> : null;
}
