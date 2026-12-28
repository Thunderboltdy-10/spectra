"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import { useState, type CSSProperties, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/icons";
import { useWorkPreviews } from "../artifacts/use-work-previews";
import { presentNode, presentWork } from "../artifacts/presentation";
import { usePeek } from "../components/use-peek";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import { relativeTime } from "../organization/node-identity";
import { dueWords } from "../work/continue-card";
import { useFinishes } from "./finish/finish-store";
import { WorkFlap } from "./finish/work-flap";
import { continueWork, nameWork, openFromWork } from "./open-work";
import { useWorkUnitActions } from "./use-work-units";
import { goOn, useWays, Ways } from "./ways";
import { cardLine, facesOf, paperOf, type WorkUnitRead } from "./work-unit-model";

const PEEK_ROOM = 360;
const PEEK_HEIGHT = 460;

const hueOf = (paper?: ReturnType<typeof paperOf>) => (paper ? (presentWork(paper.blueprintKey, paper.title, paper.nativeFormat) ?? presentWork("resource")).color : "var(--text-tertiary)");

/*
 * A work to pick up: a paper sleeve with its two leading artifacts standing
 * out of it, their tops readable. On the sleeve is what was done last and what
 * comes next in one short text, and the ways to go on. The sleeve is thin, so
 * the colours of what it holds come through. Resting on it lists everything in
 * it. Whatever is pressed opens beside the page; the card opens the work's own page.
 */
export function WorkUnitCard({ unit }: { unit: WorkUnitRead }) {
  const actions = useWorkUnitActions();
  const [menu, setMenu] = useState<{ x: number; y: number; paper?: { id: string; title: string } } | null>(null);
  const peek = usePeek<HTMLElement>({ off: Boolean(menu), room: PEEK_ROOM, height: PEEK_HEIGHT });
  const openPaper = (artifactId: string) => {
    peek.close();
    openFromWork(String(unit.workUnitId), artifactId);
  };
  const { faces, more } = facesOf(unit.links);
  const papers = faces.map(paperOf);
  const previewOf = useWorkPreviews(papers);
  const done = unit.status === "completed";
  // Finished, and still to be closed in front of them.
  const waiting = useFinishes((state) => Boolean(state.pending[String(unit.workUnitId)])) && done;
  const due = unit.dueDay && !done ? dueWords(unit.dueDay, unit.dueTime) : null;
  const line = cardLine(unit);
  const { ways } = useWays(unit);
  const it = { id: String(unit.workUnitId), title: unit.title };
  const openMenu = (event: MouseEvent, paper?: { id: string; title: string }) => {
    event.preventDefault();
    event.stopPropagation();
    peek.close();
    setMenu({ x: event.clientX, y: event.clientY, paper });
  };
  const takeOut = ({ id, title }: { id: string; title: string }) => void actions.takeOut(it, { id, title, role: unit.links.find((link) => String(link.artifactId) === id)?.role });

  return (
    <article
      ref={peek.card}
      {...peek.restProps}
      className="unit-card"
      aria-label={unit.title}
      style={{ "--sleeve-a": hueOf(papers[0]), "--sleeve-b": hueOf(papers[1] ?? papers[0]) } as CSSProperties}
      data-work-unit-drop={it.id}
      {...objectAttrs("work", it.id)}
      data-work-unit-name={unit.title}
      data-done={done || undefined}
      data-waiting={waiting || undefined}
      onContextMenu={openMenu}
    >
      <button type="button" className="unit-card-open" aria-label={`Open ${unit.title}`} onClick={() => continueWork(it.id, "overview")} />
      <div className="unit-card-papers" data-count={papers.length}>
        {papers.map((paper) => (
          <button key={paper._id} type="button" className="unit-card-paper" style={workCardStyle(paper.blueprintKey, null, paper.title, paper.nativeFormat)} aria-label={`Open ${paper.title}`} title={paper.title} onClick={() => openPaper(paper._id)} onContextMenu={(event) => openMenu(event, { id: paper._id, title: paper.title })}>
            <WorkCardBody bare type={paper.blueprintKey} title={paper.title} nativeFormat={paper.nativeFormat} preview={previewOf(paper)} />
          </button>
        ))}
      </div>
      {/* The papers go down behind it, so a press on it is the card's, not theirs. */}
      <span aria-hidden className="unit-card-sleeve" onClick={() => continueWork(it.id, "overview")} />
      {done ? <WorkFlap /> : null}
      <div className="unit-card-words">
        <h3 className="unit-card-title">{unit.title}</h3>
        {due ? (
          <span className="unit-card-due" data-soon={due.soon || undefined} title={due.words}>
            {due.short}
          </span>
        ) : null}
        <p className="unit-card-line">
          {line.last ? <span>{line.last} </span> : null}
          {line.next ? <strong>Next: {line.next}</strong> : null}
          {papers.length || line.next ? null : "Drop something here to start."}
        </p>
      </div>
      <div className="unit-card-foot">
        {done ? (
          <Button variant="primary" onClick={() => continueWork(it.id, "overview")} aria-label={`Review ${unit.title}`}>
            <Icon name="openFull" size={16} />
            Review
          </Button>
        ) : (
          <Button variant="primary" onClick={() => goOn(unit)} aria-label={`Continue ${unit.title}`}>
            <Icon name="play" size={16} />
            Continue
          </Button>
        )}
        {!done && ways.length > 1 ? (
          <Button variant="ghost" onClick={peek.open} aria-haspopup="true" aria-expanded={Boolean(peek.at)} aria-label={`Other ideas for ${unit.title}`}>
            <Icon name="ways" size={16} />
            Other ideas
          </Button>
        ) : null}
        {more ? (
          <button type="button" className="unit-card-more" onClick={peek.open} aria-label={`${more} more in ${unit.title}`}>
            {more} more
          </button>
        ) : null}
      </div>
      {peek.at ? createPortal(<WorkPeek unit={unit} list={peek.listProps} onOpen={openPaper} onTakeOut={takeOut} onClose={peek.close} />, layerRoot()) : null}
      {menu ? (
        <DropdownMenu open onOpenChange={(open) => (open ? undefined : setMenu(null))}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden style={{ position: "fixed", left: menu.x, top: menu.y, width: 0, height: 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="w-[224px]" layer="composer-dock" collisionPadding={{ bottom: 16 }}>
            {menu.paper ? (
              <>
                <DropdownMenuItem onSelect={() => openPaper(menu.paper!.id)}>
                  <Icon name="arrowRight" size={14} className="text-[var(--text-tertiary)]" />
                  <span className="min-w-0 truncate">Open {menu.paper.title}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => takeOut(menu.paper!)}>
                  <Icon name="close" size={14} className="text-[var(--text-tertiary)]" />
                  Take out of this work
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem onSelect={() => goOn(unit)}>
              <Icon name="arrowRight" size={14} className="text-[var(--text-tertiary)]" />
              Continue
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => continueWork(it.id, "overview")}>
              <Icon name="openFull" size={14} className="text-[var(--text-tertiary)]" />
              Open the whole work
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                nameWork(it.id);
                continueWork(it.id, "overview");
              }}
            >
              <Icon name="edit" size={14} className="text-[var(--text-tertiary)]" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void actions.setStatus(it, done ? "active" : "completed")}>
              <Icon name={done ? "undo" : "check"} size={14} className="text-[var(--text-tertiary)]" />
              {done ? "Reopen" : "Mark complete"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-[var(--danger)] data-[highlighted]:text-[var(--danger)]" onSelect={() => void actions.remove(it)}>
              <Icon name="trash" size={14} />
              Remove this work
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </article>
  );
}

/** Everything in a work, beside its card: the ways to go on with it, then each of its artifacts. */
function WorkPeek({ unit, list, onOpen, onTakeOut, onClose }: { unit: WorkUnitRead; list: ReturnType<typeof usePeek>["listProps"]; onOpen: (artifactId: string) => void; onTakeOut: (artifact: { id: string; title: string }) => void; onClose: () => void }) {
  const now = Date.now();
  const { faces } = facesOf(unit.links, unit.links.length);
  return (
    <div {...list} role="group" aria-label={`In ${unit.title}`} className="folder-peek unit-peek spectra-thin-scrollbar">
      {unit.status === "active" ? <Ways unit={unit} small onTaken={onClose} /> : null}
      <button
        type="button"
        className="folder-peek-title"
        onClick={() => {
          onClose();
          continueWork(String(unit.workUnitId), "overview");
        }}
      >
        <span className="min-w-0 truncate">In {unit.title}</span>
        <Icon name="chevronRight" size={12} />
      </button>
      {faces.length ? (
        <ul>
          {faces.map((link) => {
            const look = presentNode(link.type, link.title, link.nativeFormat);
            return (
              <li key={link.artifactId} className="unit-peek-row" style={{ "--sheet-hue": look.color } as CSSProperties}>
                <button type="button" className="folder-peek-item" onClick={() => onOpen(String(link.artifactId))}>
                  <Icon name={look.glyph} size={14} />
                  <span className="folder-peek-name">{link.title}</span>
                  <span className="folder-peek-when">{relativeTime(link.updatedAt, now)}</span>
                </button>
                <button type="button" className="unit-peek-out" aria-label={`Take ${link.title} out of ${unit.title}`} title="Take out of this work" onClick={() => onTakeOut({ id: String(link.artifactId), title: link.title })}>
                  <Icon name="close" size={12} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="folder-peek-more">Nothing in it yet.</p>
      )}
    </div>
  );
}
