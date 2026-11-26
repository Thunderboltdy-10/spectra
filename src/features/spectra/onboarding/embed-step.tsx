"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { workTypeMeta } from "../components/artifact-card";
import { workCardStyle } from "../components/work-card";
import { Stepper } from "../components/artifact-embed-stepper";
import { WORK_SHOWN, type EmbedDemoKind } from "./embed-demo";

/*
 * Setup's page to try embedding on: type / (or press the line), choose an
 * artifact, and it is there, live, in the page it was asked for. How much of
 * it shows is chosen the same way it is in a real document.
 */

type Show = "one" | "all";
const SHOW_OPTIONS = [
  { value: "one", label: "One at a time" },
  { value: "all", label: "All in order" },
] as const;

const KINDS = Object.keys(WORK_SHOWN) as EmbedDemoKind[];

function Embedded({ kind, show, onChange }: { kind: EmbedDemoKind; show: Show; onChange: () => void }) {
  const [at, setAt] = useState(0);
  const { title, noun, parts } = WORK_SHOWN[kind];
  const Icon = workTypeMeta[kind].icon;
  const shown = show === "all" ? parts : [parts[at] ?? parts[0]!];
  return (
    <figure className="setup-embed-live" style={workCardStyle(kind)}>
      <figcaption>
        <Icon className="size-3.5" aria-hidden />
        {title}
        <button type="button" onClick={onChange}>
          Embed something else
        </button>
      </figcaption>
      <div className="setup-embed-parts">
        {shown.map((part) => (
          <div key={part.name} className="setup-embed-part">
            <part.Face />
          </div>
        ))}
      </div>
      {show === "one" ? <Stepper index={at} count={parts.length} noun={noun} name={parts[at]?.name} onStep={setAt} /> : null}
    </figure>
  );
}

function EmbedTry({ onPlaced }: { onPlaced: () => void }) {
  const [choosing, setChoosing] = useState(false);
  const [active, setActive] = useState(0);
  const [placed, setPlaced] = useState<EmbedDemoKind | null>(null);
  const [show, setShow] = useState<Show>("one");

  const place = (kind: EmbedDemoKind) => {
    setPlaced(kind);
    setChoosing(false);
    onPlaced();
  };

  // "/" anywhere on this step, as it is in a page.
  useEffect(() => {
    if (placed) return;
    const press = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable='true']");
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!choosing) {
        if (event.key !== "/") return;
        event.preventDefault();
        setChoosing(true);
        return;
      }
      if (event.key === "Escape") setChoosing(false);
      else if (event.key === "ArrowDown") setActive((value) => Math.min(KINDS.length - 1, value + 1));
      else if (event.key === "ArrowUp") setActive((value) => Math.max(0, value - 1));
      else if (event.key === "Enter") place(KINDS[active]!);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- place only sets state
  }, [active, choosing, placed]);

  return (
    <div className="setup-embed">
      <article className="setup-embed-page">
        <h2>Waves</h2>
        <p>A wave carries energy from one place to another without carrying the matter along.</p>
        {placed ? (
          <Embedded
            kind={placed}
            show={show}
            onChange={() => {
              setPlaced(null);
              setChoosing(true);
            }}
          />
        ) : choosing ? (
          <>
            <p className="setup-embed-caret">/Embed</p>
            <ul role="listbox" aria-label="Artifacts to embed" className="inline-reference-results setup-embed-list">
              {KINDS.map((kind, index) => {
                const Icon = workTypeMeta[kind].icon;
                return (
                  <li
                    key={kind}
                    role="option"
                    aria-selected={index === active}
                    data-active={index === active || undefined}
                    style={workCardStyle(kind)}
                    onPointerEnter={() => setActive(index)}
                    onClick={() => place(kind)}
                  >
                    <span className="inline-reference-icon">
                      <Icon className="size-3.5" aria-hidden />
                    </span>
                    <span className="inline-reference-name">{WORK_SHOWN[kind].title}</span>
                    <span className="inline-reference-kind">{workTypeMeta[kind].label}</span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <button type="button" className="setup-embed-start" onClick={() => setChoosing(true)}>
            Type <kbd>/</kbd> and choose Embed
          </button>
        )}
        {placed ? <p>The distance between two crests is its wavelength.</p> : null}
      </article>
      {placed ? (
        <div className="setup-embed-after">
          <span>How much of it shows here</span>
          <Segmented size="compact" label="How much of it shows here" value={show} options={SHOW_OPTIONS} onChange={setShow} />
        </div>
      ) : null}
    </div>
  );
}

export function EmbedStep({
  frame: Frame,
  onDone,
  onBack,
}: {
  frame: (props: { title: string; about: ReactNode; children?: ReactNode; actions?: ReactNode }) => ReactNode;
  onDone: () => void;
  onBack?: () => void;
}) {
  const [placed, setPlaced] = useState(false);
  return (
    <Frame
      title="Put one artifact inside another"
      about={
        placed
          ? "It stays live: change the original and it changes here too. You can also ask Spectra to do it, like “put my flashcards under this heading”."
          : "Bring a visualisation, flashcards or a board into your notes, right where you need it. Try it on this page."
      }
      actions={
        <>
          {onBack ? (
            <Button variant="ghost" onClick={onBack}>
              Back
            </Button>
          ) : (
            <span />
          )}
          <Button variant="primary" onClick={onDone}>
            Continue
          </Button>
        </>
      }
    >
      <EmbedTry onPlaced={() => setPlaced(true)} />
    </Frame>
  );
}
