"use client";

import { useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import type { ProposalRead } from "../../../../convex/proposals";
import { presentNode, presentWork, type PresentedWorkType } from "../artifacts/presentation";
import { useWorkPreviews } from "../artifacts/use-work-previews";
import { openWorkInSide } from "../components/side-open";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import { coverInk, useEngravingFor } from "../organization/workspace-engraving";
import { Engraving, WorkspaceMotif } from "../organization/workspace-motif";
import { workspaceInk } from "../organization/node-identity";
import { dueWords } from "../work/continue-card";
import { failureWords, itemsWords } from "./proposal-words";
import { useProposalAnswers, type Answered } from "./use-proposals";

/*
 * Something Spectra would make or tidy, drawn as it would look: a workspace's
 * cover, a folder, a work, with what would go in each (docs/product/PROPOSALS.md).
 * What isn't there yet is an outline, and fills in while Accept is under the
 * pointer. Nothing exists until it is pressed, and any of it can be left out
 * or named differently first.
 */

type Place = ProposalRead["places"][number];
type Item = Place["items"][number];

const ITEMS_SHOWN = 6;
const PAPERS = 2;

const placeLook = (kind: Item["kind"]) => kind === "folder" || kind === "workspace";
function itemLook({ kind, typeKey, title }: { kind: Item["kind"]; typeKey?: string; title: string }) {
  if (placeLook(kind)) return { glyph: "folder" as const, color: "var(--folder-kraft)" };
  if (kind === "thread") return { glyph: "conversations" as const, color: "var(--text-tertiary)" };
  return presentNode(typeKey ?? "document", title);
}

export function ProposalCard({ proposal, onAnswered, onLook }: { proposal: ProposalRead; onAnswered: (answered: Answered) => void; /** One of its artifacts was opened beside the page: what is over the page gets out of the way. */ onLook?: () => void }) {
  const look = (artifactId: string) => {
    openWorkInSide(artifactId);
    onLook?.();
  };
  const { answer } = useProposalAnswers();
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const { places, works, renames, needs } = proposal;
  const [work] = works;
  const several = works.length > 1;
  const roots = places.filter((place) => !place.into || !places.some((other) => other.id === place.into));
  const made = places.filter((place) => place.isNew);
  const lead = made.find((place) => !out.has(place.key!));

  const toggle = (id: string) =>
    setOut((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // Leaving a place out leaves out what would be in it.
  const placeOut = (place: Place): boolean => {
    if (place.key && out.has(place.key)) return true;
    const parent = places.find((other) => other.id === place.into);
    return Boolean(parent && placeOut(parent));
  };
  const something =
    works.some(({ key }) => !key || !out.has(key)) ||
    renames.some(({ id }) => !out.has(id)) ||
    places.some((place) => !placeOut(place) && (place.isNew || place.items.some(({ id }) => !out.has(id))));

  const respond = async (accept: boolean) => {
    setBusy(true);
    setFailed(null);
    try {
      const chosen = name?.trim();
      onAnswered(await answer(proposal.proposalId, accept, accept ? { ...(out.size ? { leaveOut: [...out] } : {}), ...(chosen ? { name: chosen } : {}) } : {}));
    } catch (error) {
      setFailed(failureWords(error));
      setBusy(false);
    }
  };

  const drawing = { out, toggle, look, naming: lead?.id ?? null, name, setName, canDrop: made.length > 1, places, placeOut };
  const shared = places.find((place) => place.shared && !placeOut(place));
  return (
    <article className="proposal" aria-label={`Suggested: ${proposal.title}`}>
      <p className="proposal-why">{proposal.why ?? (several ? "What you seem to be in the middle of." : work && !places.length ? "These look like one piece of work." : renames.length && !places.length ? "A clearer name would help." : "This could be tidier.")}</p>
      {several ? (
        <div className="proposal-works">
          {works.map((each) => (
            <WorkDrawing key={each.key ?? each.title} work={each} out={out} toggle={toggle} look={look} gone={Boolean(each.key && out.has(each.key))} />
          ))}
        </div>
      ) : null}
      {roots.length ? (
        <div className="proposal-places">
          {roots.map((place) => (
            // Sorting into several places that are there already: each is a label, and the things are what is looked at.
            <PlaceDrawing key={place.id} place={place} label={roots.length > 1 && !place.isNew && !place.waiting} {...drawing} />
          ))}
        </div>
      ) : null}
      {work && !several ? <WorkDrawing work={work} out={out} toggle={toggle} look={look} {...(lead ? {} : { name, setName })} /> : null}
      {renames.length ? (
        <ul className="proposal-renames">
          {renames.map((each) => {
            const look = itemLook({ ...each, title: each.from });
            return (
              <li key={each.id}>
                <button type="button" role="checkbox" aria-checked={!out.has(each.id)} aria-label={`Rename ${each.from} to ${each.name}`} className="proposal-rename" title={out.has(each.id) ? "Put it back" : "Leave it out"} onClick={() => toggle(each.id)}>
                  <Icon name={look.glyph} size={15} style={{ color: look.color }} />
                  <del>{each.from}</del>
                  <Icon name="arrowRight" size={12} />
                  <ins>{each.name}</ins>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {needs.length ? <p className="proposal-note">Builds on {needs.map((need) => need.title).join(" and ")}. Accepting this accepts {needs.length === 1 ? "both" : "all of them"}.</p> : null}
      {shared ? <p className="proposal-note">People in {shared.intoName ?? shared.name} will see what goes in.</p> : null}
      {failed ? (
        <p role="alert" className="proposal-note" data-failed>
          {failed}
        </p>
      ) : null}
      <div className="proposal-foot">
        <Button variant="primary" className="proposal-accept" disabled={busy || !something} onClick={() => void respond(true)}>
          {several ? "Add it all" : "Accept"}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void respond(false)}>
          {several ? "Not now" : "Decline"}
        </Button>
      </div>
    </article>
  );
}

type Drawing = {
  out: ReadonlySet<string>;
  toggle: (id: string) => void;
  /** Opens one of the artifacts in it, to see what it is. */
  look: (artifactId: string) => void;
  /** The place whose name can be typed: the first one it makes. */
  naming: string | null;
  name: string | null;
  setName: (name: string) => void;
  canDrop: boolean;
  places: readonly Place[];
  placeOut: (place: Place) => boolean;
};

/** One place as it would look: itself, what goes in it, and the new places inside it. */
function PlaceDrawing({ place, label = false, ...drawing }: { place: Place; label?: boolean } & Drawing) {
  const { out, toggle, look, naming, places, placeOut } = drawing;
  const [all, setAll] = useState(false);
  const inside = places.filter((other) => other.into === place.id);
  const kept = place.items.filter(({ id }) => !out.has(id));
  const gone = placeOut(place);
  const shown = all ? place.items : place.items.slice(0, ITEMS_SHOWN);
  const dropped = Boolean(place.key && out.has(place.key));
  const count = kept.length + inside.length;
  const meta = place.isNew ? (count ? itemsWords(count) : "Empty") : place.waiting ? "Suggested too" : count ? `${itemsWords(count)} more` : itemsWords(place.has);
  const title = naming === place.id ? <NameField label={place.kind === "workspace" ? "Space name" : "Folder name"} value={drawing.name ?? place.name} onChange={drawing.setName} /> : place.name;

  return (
    <div className="proposal-place" data-label={label || undefined} data-out={gone || undefined}>
      <div className="proposal-place-head">
        {place.kind === "workspace" ? (
          <CoverDrawing place={place} title={title} name={naming === place.id ? (drawing.name ?? place.name) : place.name} meta={meta} />
        ) : place.kind === "folder" && label ? (
          <p className="proposal-shelf">
            <Icon name="folder" size={16} style={place.color ? { color: place.color } : undefined} />
            <span className="truncate">{place.name}</span>
          </p>
        ) : place.kind === "folder" ? (
          <FolderDrawing place={place} title={title} meta={meta} items={kept} />
        ) : (
          <p className="proposal-top">
            <Icon name="library" size={16} />
            Library
          </p>
        )}
        {place.isNew && place.intoName && !places.some((other) => other.id === place.into) ? <p className="proposal-into">In {place.intoName}</p> : null}
        {place.key && drawing.canDrop ? (
          <button type="button" className="proposal-drop" aria-pressed={dropped} onClick={() => toggle(place.key!)}>
            {dropped ? "Put it back" : "Leave it out"}
          </button>
        ) : null}
      </div>
      {!gone && (place.items.length || inside.length) ? (
        <div className="proposal-inside">
          {place.items.length ? (
            <ul className="proposal-items" aria-label={`Goes in ${place.name}`}>
              {shown.map((item) => (
                <ItemChip key={item.id} item={item} kept={!out.has(item.id)} onToggle={() => toggle(item.id)} onLook={item.artifactId ? () => look(item.artifactId!) : undefined} />
              ))}
              {place.items.length > ITEMS_SHOWN ? (
                <li>
                  <button type="button" className="proposal-more" aria-expanded={all} onClick={() => setAll((now) => !now)}>
                    {all ? "Show fewer" : `${place.items.length - ITEMS_SHOWN} more`}
                  </button>
                </li>
              ) : null}
            </ul>
          ) : null}
          {inside.map((other) => (
            <PlaceDrawing key={other.id} place={other} {...drawing} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ItemChip({ item, kept, onToggle, onLook }: { item: { id: string; title: string; kind: Item["kind"]; typeKey?: string; from?: string | null }; kept: boolean; onToggle: () => void; onLook?: () => void }) {
  const look = itemLook(item);
  return (
    <li className="proposal-chip" data-look={onLook ? "" : undefined}>
      <button type="button" role="checkbox" aria-checked={kept} className="proposal-item" title={`${kept ? "Leave it out" : "Put it back"}${item.from ? `. It is in ${item.from} now.` : ""}`} onClick={onToggle}>
        <Icon name={look.glyph} size={15} style={{ color: look.color }} />
        <span className="truncate">{item.title}</span>
        {item.from ? <span className="proposal-from">from {item.from}</span> : null}
      </button>
      {onLook ? (
        <button type="button" className="proposal-look" aria-label={`Open ${item.title}`} title="Open it" onClick={onLook}>
          <Icon name="openFull" size={13} />
        </button>
      ) : null}
    </li>
  );
}

function NameField({ label, value, onChange, wraps }: { label: string; value: string; onChange: (name: string) => void; wraps?: boolean }) {
  if (wraps)
    return (
      <textarea
        aria-label={label}
        title="Name it"
        rows={1}
        value={value}
        maxLength={120}
        spellCheck={false}
        className="proposal-name"
        onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
        onChange={(event) => onChange(event.target.value.replace(/\n+/g, " "))}
      />
    );
  return <input aria-label={label} title="Name it" value={value} maxLength={120} spellCheck={false} className="proposal-name" onChange={(event) => onChange(event.target.value)} />;
}

function CoverDrawing({ place, name, title, meta }: { place: Place; name: string; title: React.ReactNode; meta: string }) {
  const motif = useEngravingFor(place.isNew ? name : "");
  return (
    <div className="workspace-cover" data-proposed={place.isNew || place.waiting || undefined} style={coverInk(workspaceInk(place.color))}>
      {place.isNew ? <Engraving key={motif} motif={motif} seed={place.id} /> : <WorkspaceMotif id={place.nodeId ?? place.id} name={place.name} motif={place.motif} />}
      <span className="workspace-cover-name">{title}</span>
      <span className="workspace-cover-foot">{meta}</span>
    </div>
  );
}

function FolderDrawing({ place, title, meta, items }: { place: Place; title: React.ReactNode; meta: string; items: readonly Item[] }) {
  const sheets = items.slice(0, 2);
  return (
    <div className="folder-card" data-proposed={place.isNew || place.waiting || undefined}>
      <span aria-hidden className="folder-card-sheets" data-count={sheets.length}>
        {sheets.map((item) => {
          const look = itemLook(item);
          return (
            <span key={item.id} className="folder-card-sheet" style={{ "--sheet-hue": look.color } as CSSProperties}>
              <Icon name={look.glyph} size={11} />
              <span>{item.title}</span>
            </span>
          );
        })}
      </span>
      <span className="folder-card-front">
        <span className="folder-card-name">{title}</span>
        <span className="folder-card-meta">
          <Icon name="folder" size={14} style={place.color ? { color: place.color } : undefined} />
          {meta}
        </span>
      </span>
    </div>
  );
}

/** A work as its card would stand on the desk, its first two artifacts in it. */
function WorkDrawing({ work, gone = false, out, toggle, look, name, setName }: { work: ProposalRead["works"][number]; /** Left out of a card of several. */ gone?: boolean; out: ReadonlySet<string>; toggle: (id: string) => void; look: (artifactId: string) => void; name?: string | null; setName?: (name: string) => void }) {
  const kept = work.artifacts.filter(({ artifactId }) => !out.has(artifactId));
  const papers = kept.slice(0, PAPERS).map(({ artifactId, title, type, updatedAt }) => ({ _id: String(artifactId), blueprintKey: type as PresentedWorkType, title, updatedAt }));
  const previewOf = useWorkPreviews(papers);
  const hue = (at: number) => (papers[at] ? (presentWork(papers[at].blueprintKey, papers[at].title) ?? presentWork("resource")).color : "var(--text-tertiary)");
  const due = work.dueDay ? dueWords(work.dueDay, work.dueTime) : null;
  return (
    <div className="proposal-work" data-out={gone || undefined}>
      <div className="unit-card" data-proposed style={{ "--sleeve-a": hue(0), "--sleeve-b": hue(papers[1] ? 1 : 0) } as CSSProperties}>
        <div className="unit-card-papers" data-count={papers.length}>
          {papers.map((paper) => (
            <button key={paper._id} type="button" className="unit-card-paper" style={workCardStyle(paper.blueprintKey, null, paper.title)} aria-label={`Open ${paper.title}`} title={paper.title} onClick={() => look(paper._id)}>
              <WorkCardBody bare type={paper.blueprintKey} title={paper.title} preview={previewOf(paper)} />
            </button>
          ))}
        </div>
        <span aria-hidden className="unit-card-sleeve" />
        <div className="unit-card-words">
          <h3 className="unit-card-title">{setName ? <NameField wraps label="Work name" value={name ?? work.title} onChange={setName} /> : work.title}</h3>
          {due ? <span className="unit-card-due">{due.short}</span> : null}
          {work.goal && work.goal !== work.title ? <p className="unit-card-line">{work.goal}</p> : null}
        </div>
      </div>
      {work.next ? (
        <p className="proposal-next">
          <Icon name="arrowRight" size={13} />
          {work.next}
        </p>
      ) : null}
      {work.key ? (
        <button type="button" className="proposal-drop" aria-pressed={gone} aria-label={`${gone ? "Put back" : "Leave out"} ${work.title}`} onClick={() => toggle(work.key!)}>
          {gone ? "Put it back" : "Leave it out"}
        </button>
      ) : null}
      {/* Beside others, the papers in it say what is in it already; only what they don't show is listed. */}
      {work.artifacts.length > (work.key ? PAPERS : 0) && !gone ? (
        <ul className="proposal-items" aria-label={`In ${work.title}`}>
          {work.artifacts.map(({ artifactId, title, type }) => (
            <ItemChip key={artifactId} item={{ id: artifactId, title, kind: "work", typeKey: type }} kept={!out.has(artifactId)} onToggle={() => toggle(artifactId)} onLook={() => look(artifactId)} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
