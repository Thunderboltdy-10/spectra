"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, OverflowMenu } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DayField, TimeField } from "@/components/ui/when-fields";
import { cn } from "@/lib/utils";
import type { Id } from "../../../../convex/_generated/dataModel";
import { presentNode } from "../artifacts/presentation";
import { useWorkPreviews } from "../artifacts/use-work-previews";
import { openShare } from "../components/share/share-anywhere";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import type { SetWork } from "../panes/library-sets";
import { artifactSeed, tabDrag } from "../panes/pane-drop";
import { usePlaceActions } from "../places/use-places";
import { ArtifactFinder, useArtifactFinder, type FoundArtifact } from "../semantic/artifact-finder";
import { useRelated } from "../semantic/use-semantic";
import { dueWords } from "../work/continue-card";
import { foundWork } from "./new-work";
import { nameWork, openFromWork, showOverview, useOpenWork } from "./open-work";
import { useWorkUnit, useWorkUnitActions } from "./use-work-units";
import { Ways } from "./ways";
import { goesOn } from "./removed-works";
import { useWorkChat } from "./use-work-chat";
import { WorkChat } from "./work-chat";
import { OnlyYou, OthersDid, useKeepPrivate, WorkPeople } from "./work-shared";
import { facesOf, groupsOf, paperOf, ROLES, type WorkRole, type WorkUnitRead } from "./work-unit-model";

/*
 * A work, open (docs/product/WORK.md). Its page, and a tab for each of its
 * things that was opened full screen, over whichever of them is in front. What
 * is only pressed opens beside, as any artifact does, and gets no tab.
 * Dragging a tab onto what is open lays the two side by side.
 */

type Actions = {
  /** Shows one of its artifacts, back where it was if it was side by side. */
  onShow: (artifact: SetWork) => void;
  /** Lays one beside what is open. */
  onBeside: (artifact: SetWork) => void;
  /** Its tab goes, and it with it if it was open. */
  onPutAway: (artifactId: string) => void;
};

export function WorkFrame({
  unitId,
  open,
  tabs = open,
  lead,
  onTitle,
  onGone,
  children,
  ...actions
}: Actions & {
  /** The work this tab is. Without one it is only things side by side, and this draws nothing of its own. */
  unitId: string | undefined;
  open: readonly string[];
  /** Those opened full screen here, in the order they were. */
  tabs?: readonly string[];
  /** Back, forward and the Library's top, as in every place of the Library. */
  lead: ReactNode;
  onTitle: (title: string) => void;
  onGone: () => void;
  children: ReactNode;
}) {
  const unit = useWorkUnit(unitId);
  const overview = useOpenWork((state) => Boolean(unitId && state.overview[unitId]));
  const shown = Boolean(unitId) && (overview || !open.length);
  const tell = useRef({ onTitle, onGone });
  useEffect(() => void (tell.current = { onTitle, onGone }));
  const title = unit?.title;
  useEffect(() => {
    if (title) tell.current.onTitle(title);
  }, [title]);
  const gone = Boolean(unitId) && unit === null;
  useEffect(() => {
    if (gone) tell.current.onGone();
  }, [gone]);
  return (
    // What is open in it is its own row: the panel beside the work never counts it.
    <div className="work-frame" data-split-host data-bar={unitId ? "" : undefined}>
      {unitId ? unit ? <WorkBar unit={unit} open={open} tabs={tabs} overview={shown} lead={lead} {...actions} /> : <div className="work-bar">{lead}</div> : null}
      <div className="work-frame-body">
        {/* Kept as it is under the work's page: an editor in it stays connected, at its own size. */}
        <div className="work-frame-tiles" inert={shown} data-under={shown || undefined}>
          {children}
        </div>
        {shown ? <div className="work-frame-page spectra-thin-scrollbar">{unit ? <WorkOverview key={unit.workUnitId} unit={unit} {...actions} /> : null}</div> : null}
      </div>
    </div>
  );
}

const asWork = (link: WorkUnitRead["links"][number]): SetWork => ({ id: String(link.artifactId), title: link.title, type: link.type });

function useLinkEdits(unit: WorkUnitRead) {
  const { edit, takeOut } = useWorkUnitActions();
  const id = String(unit.workUnitId);
  const { title, links: held } = unit;
  return useMemo(
    () => ({
      add: (works: readonly SetWork[]) => edit(id, [{ kind: "add_links", links: works.map((work) => ({ artifactId: work.id as Id<"spectraArtifacts">, role: "material" })) }], "Those were not added."),
      take: (artifactId: string) => edit(id, [{ kind: "remove_links", artifactIds: [artifactId as Id<"spectraArtifacts">] }]),
      /** Out of the work, said with an Undo: it was put in on purpose, or by Spectra. */
      takeOut: (work: SetWork) => takeOut({ id, title }, { ...work, role: held.find((link) => String(link.artifactId) === work.id)?.role }),
      use: (artifactId: string, role: WorkRole) => edit(id, [{ kind: "set_role", artifactId: artifactId as Id<"spectraArtifacts">, role }]),
      notFor: (artifactIds: readonly string[]) => edit(id, [{ kind: "not_for", artifactIds: artifactIds.map((each) => each as Id<"spectraArtifacts">) }]),
    }),
    [edit, held, id, takeOut, title],
  );
}

function WorkBar({ unit, open, tabs, overview, lead, onShow, onBeside, onPutAway }: Actions & { unit: WorkUnitRead; open: readonly string[]; tabs: readonly string[]; overview: boolean; lead: ReactNode }) {
  const actions = useWorkUnitActions();
  const { leave } = usePlaceActions();
  const links = useLinkEdits(unit);
  const id = String(unit.workUnitId);
  const it = { id, title: unit.title };
  const done = unit.status === "completed";
  const chat = useWorkChat();
  const aside = useOpenWork((state) => state.aside[id]);
  const [menu, setMenu] = useState<{ x: number; y: number; work: SetWork } | null>(null);
  const together = new Set(aside?.open.map((work) => work.id));
  return (
    <div className="work-bar" role="toolbar" aria-label={unit.title}>
      {lead}
      <div className="work-tabs spectra-thin-scrollbar">
        <button type="button" className="work-tab" data-page aria-current={overview ? "page" : undefined} onClick={() => showOverview(id, true)}>
          <span className="truncate">{unit.title}</span>
        </button>
        {tabs.map((tab) => {
          const link = unit.links.find((each) => String(each.artifactId) === tab);
          if (!link) return null;
          const work = asWork(link);
          const look = presentNode(work.type, work.title, link.nativeFormat);
          const isOpen = open.includes(work.id);
          return (
            <span key={work.id} className="work-tab-slot" data-open={(isOpen && !overview) || undefined} data-together={(!isOpen && together.has(work.id)) || undefined} {...tabDrag(artifactSeed(work.id, work.title, look.glyph))}>
              <button
                type="button"
                className="work-tab"
                aria-current={isOpen && !overview ? "page" : undefined}
                title={work.title}
                onClick={(event) => (event.ctrlKey || event.metaKey ? onBeside(work) : onShow(work))}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  onBeside(work);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ x: event.clientX, y: event.clientY, work });
                }}
              >
                <Icon name={look.glyph} size={14} style={{ color: look.color }} />
                <span className="truncate">{work.title}</span>
              </button>
              <button type="button" className="work-tab-close" aria-label={`Close ${work.title}`} title="Close" onClick={() => onPutAway(work.id)}>
                <Icon name="close" size={11} />
              </button>
            </span>
          );
        })}
      </div>
      {unit.shared?.level === "read" ? null : <AddToWork unit={unit} />}
      <OverflowMenu
        label={`${unit.title}: more`}
        align="end"
        size={30}
        items={[
          ...(unit.shared && !unit.shared.mine ? [] : [{ key: "share", label: "Share…", icon: "share" as const }]),
          ...(unit.shared?.level === "read" ? [] : [{ key: "rename", label: "Rename", icon: "edit" as const }]),
          ...(unit.mainThreadId ? [{ key: "renew", label: "Start its chat afresh", icon: "retry" as const }] : []),
          ...(unit.shared && !unit.shared.mine
            ? [{ key: "leave", label: "Leave this work", icon: "close" as const, divided: true }]
            : [
                { key: "done", label: done ? "Reopen" : "Mark complete", icon: done ? ("undo" as const) : ("check" as const) },
                { key: "remove", label: "Remove this work", icon: "trash" as const, divided: true },
              ]),
        ]}
        onSelect={(key) => {
          if (key === "rename") {
            showOverview(id, true);
            nameWork(id);
          } else if (key === "share") openShare({ resourceType: "work", resourceId: id, title: unit.title });
          else if (key === "leave") void leave("work", { id, name: unit.title });
          else if (key === "renew") void chat.renew(id);
          else if (key === "done") void actions.setStatus(it, done ? "active" : "completed");
          else void actions.remove(it);
        }}
      />
      {menu ? (
        <DropdownMenu open onOpenChange={(next) => (next ? undefined : setMenu(null))}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden style={{ position: "fixed", left: menu.x, top: menu.y, width: 0, height: 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="w-[216px]" layer="composer-dock">
            <LinkMenu unit={unit} work={menu.work} isOpen={open.includes(menu.work.id)} onShow={onShow} onBeside={onBeside} onPutAway={onPutAway} links={links} />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

function LinkMenu({ unit, work, isOpen, onPanel, onShow, onBeside, onPutAway, links }: { unit: WorkUnitRead; work: SetWork; isOpen: boolean; /** On the work's page, a press opens beside it, so opening it whole is its own choice. */ onPanel?: () => void; onShow: (work: SetWork) => void; onBeside: (work: SetWork) => void; /** Open in the work, it goes from the screen with leaving the work. */ onPutAway?: (artifactId: string) => void; links: ReturnType<typeof useLinkEdits> }) {
  const link = unit.links.find((each) => String(each.artifactId) === work.id);
  const role = link?.role;
  const keepPrivate = useKeepPrivate(unit);
  const fixed = unit.shared?.level === "read";
  return (
    <>
      {onPanel ? (
        <DropdownMenuItem onSelect={onPanel}>
          <Icon name="arrowRight" size={14} className="text-[var(--text-tertiary)]" />
          Open
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onSelect={() => onShow(work)}>
        <Icon name={onPanel ? "openFull" : "arrowRight"} size={14} className="text-[var(--text-tertiary)]" />
        {onPanel ? "Open full screen" : "Open"}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={isOpen} onSelect={() => onBeside(work)}>
        <Icon name="board" size={14} className="text-[var(--text-tertiary)]" />
        Open side by side
      </DropdownMenuItem>
      {unit.shared && !link?.mine ? null : (
        <DropdownMenuItem onSelect={() => openShare({ resourceType: "artifact", resourceId: work.id, title: work.title, storageHome: link?.storageHome })}>
          <Icon name="share" size={14} className="text-[var(--text-tertiary)]" />
          Share…
        </DropdownMenuItem>
      )}
      {unit.shared && link?.mine && !fixed ? (
        <DropdownMenuItem onSelect={() => void keepPrivate(link, !link.private)}>
          <Icon name={link.private ? "people" : "locked"} size={14} className="text-[var(--text-tertiary)]" />
          {link.private ? "Share it here" : "Keep private"}
        </DropdownMenuItem>
      ) : null}
      {fixed ? null : <DropdownMenuSeparator />}
      {(fixed ? [] : ROLES).map((each) => (
        <DropdownMenuItem key={each.role} role="menuitemradio" aria-checked={role === each.role} onSelect={() => void links.use(work.id, each.role)}>
          <span className="grid w-[14px] place-items-center">{role === each.role ? <Icon name="check" size={13} /> : null}</span>
          {each.one}
        </DropdownMenuItem>
      ))}
      {fixed ? null : (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void links.takeOut(work).then((out) => out && isOpen && onPutAway?.(work.id))}>
            <Icon name="close" size={14} className="text-[var(--text-tertiary)]" />
            Take out of this work
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

/** What it is about, in the words to look for more of it with. */
const about = (unit: Pick<WorkUnitRead, "title" | "goal">) => (unit.goal === unit.title ? unit.title : `${unit.title}. ${unit.goal}`).slice(0, 300);

function AddToWork({ unit }: { unit: WorkUnitRead }) {
  const links = useLinkEdits(unit);
  const [open, setOpen] = useState(false);
  // What it held when this opened: what is added since stays in the list, ticked.
  const [before, setBefore] = useState<ReadonlySet<string>>(new Set());
  const held = useMemo(() => new Set(unit.links.map((link) => String(link.artifactId))), [unit.links]);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setBefore(held);
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className="work-bar-add">
          <Icon name="add" size={14} />
          Add
        </button>
      </PopoverTrigger>
      <PopoverContent sheet align="end" sideOffset={6} className="work-add" aria-label={`Add to ${unit.title}`}>
        <ArtifactFinder
          label="A name, or what it is about"
          about={about(unit)}
          without={before}
          picked={held}
          onPick={(found) => void (held.has(found.id) ? links.take(found.id) : links.add([foundWork(found)]))}
          onPickAll={(found) => void links.add(found.filter(({ id }) => !held.has(id)).map(foundWork))}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Words read as words, typed over in place: Enter or leaving keeps them, Escape puts them back. */
function Words({ value, label, placeholder, max, className, naming = false, fixed = false, onSave, onDone }: { value: string; label: string; placeholder?: string; max: number; className?: string; naming?: boolean; /** Read, not changed: somebody shared this to look at. */ fixed?: boolean; onSave: (text: string) => void; onDone?: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!naming) return;
    field.current?.focus();
    field.current?.select();
  }, [naming]);
  const leave = () => {
    const next = text?.replace(/\s+/g, " ").trim();
    if (next && next !== value) onSave(next);
    setText(null);
    onDone?.();
  };
  if (fixed && !value) return null;
  return (
    <textarea
      ref={field}
      readOnly={fixed}
      rows={1}
      value={text ?? value}
      maxLength={max}
      aria-label={label}
      placeholder={placeholder}
      spellCheck
      className={cn("work-words", className)}
      onChange={(event) => setText(event.target.value)}
      onBlur={leave}
      onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.stopPropagation();
          setText(null);
          // Left with nothing typed, so nothing is saved.
          requestAnimationFrame(() => field.current?.blur());
        }
      }}
    />
  );
}

function WorkOverview({ unit, onShow, onBeside }: Actions & { unit: WorkUnitRead }) {
  const { edit, setStatus } = useWorkUnitActions();
  const id = String(unit.workUnitId);
  const naming = useOpenWork((state) => state.naming === id);
  const links = useLinkEdits(unit);
  const papers = useMemo(() => unit.links.map(paperOf), [unit.links]);
  const previewOf = useWorkPreviews(papers);
  const paperById = new Map(papers.map((paper) => [paper._id, paper]));
  const groups = groupsOf(unit.links);
  const due = unit.dueDay ? dueWords(unit.dueDay, unit.dueTime) : null;
  const done = unit.status === "completed";
  const [menu, setMenu] = useState<{ x: number; y: number; work: SetWork } | null>(null);
  const known = unit.told || unit.decisions.length || unit.openQuestions.length || unit.criteria.length || unit.why;

  // Somebody shared it to look at: nothing here changes under this person's hands.
  const fixed = unit.shared?.level === "read";
  const mine = unit.shared?.mine !== false;
  const step = (
    <Words
      key="step"
      fixed={fixed}
      value={unit.next?.text ?? ""}
      label="Next step"
      placeholder="Or write the next step yourself"
      max={240}
      className="work-page-step"
      onSave={(text) => void edit(id, [{ kind: "set_next_step", text }])}
    />
  );

  return (
    <div className="work-page">
      <header className="work-page-head" data-place-part="head">
        <Words
          value={unit.title}
          label="Name"
          fixed={fixed}
          max={120}
          className="work-page-title"
          naming={naming}
          onSave={(text) => void edit(id, unit.goal === unit.title ? [{ kind: "set_title", text }, { kind: "set_goal", text }] : [{ kind: "set_title", text }])}
          onDone={() => naming && nameWork(null)}
        />
        <Words
          value={unit.goal === unit.title ? "" : unit.goal}
          label="What finished looks like"
          fixed={fixed}
          placeholder="What does finished look like?"
          max={400}
          className="work-page-goal"
          onSave={(text) => void edit(id, [{ kind: "set_goal", text }])}
        />
        <div className="work-page-due">
          {fixed ? (due ? <span>{due.words}</span> : null) : <DayField label="Due" value={unit.dueDay ?? ""} placeholder="Add a due day" onChange={(day) => void edit(id, [{ kind: "set_due", day }])} />}
          {unit.dueDay && !fixed ? <TimeField className="work-page-time" label="Due at" value={unit.dueTime ?? ""} placeholder="Add a time" onChange={(time) => void edit(id, [{ kind: "set_due", time: time || "none" }])} /> : null}
          {/* The day is in the field already: only being near, or past, is worth more words. */}
          {due?.soon && !done && !fixed ? <span data-soon="">{due.words}</span> : null}
          {unit.dueDay && !fixed ? (
            <button type="button" className="today-link" style={{ marginLeft: 0 }} onClick={() => void edit(id, [{ kind: "set_due" }])}>
              Clear
            </button>
          ) : null}
          <WorkPeople unit={unit} />
        </div>
      </header>

      {done ? (
        <p className="work-page-done">
          <Icon name="check" size={16} />
          <span>
            Completed. Its chat and artifacts stay.
            {unit.threadsEndAt ? ` Any earlier chats and its helpers' are deleted on ${goesOn(unit.threadsEndAt)}, unless you reopen it.` : null}
          </span>
          {mine ? (
            <button type="button" className="today-link" style={{ marginLeft: 0 }} onClick={() => void setStatus({ id, title: unit.title }, "active")}>
              Reopen
            </button>
          ) : null}
        </p>
      ) : (
        <section className="work-page-group" aria-labelledby={`next-${id}`} data-place-part="next">
          <h2 id={`next-${id}`}>What next</h2>
          <Ways unit={unit} next={step} />
          {unit.next ? null : step}
        </section>
      )}

      <WorkChat unit={unit} />

      <OthersDid unit={unit} />

      {groups.length ? (
      <div className="work-page-groups">
      {groups.map((group) => (
        <section key={group.role} aria-label={group.title || "In this work"} className="work-page-group">
          {group.title ? <h2>{group.title}</h2> : null}
          <div className="work-desk work-page-cards">
            {group.links.map((link) => {
              const work = asWork(link);
              const paper = paperById.get(work.id)!;
              return (
                <div key={work.id} className="work-page-slot" data-shared-with={link.private ? "nobody" : undefined}>
                <button
                  type="button"
                  className="work-card group"
                  style={workCardStyle(paper.blueprintKey, null, link.title, link.nativeFormat)}
                  data-work-card={link.type}
                  data-work-source={work.id}
                  onClick={(event) => (event.ctrlKey || event.metaKey ? onBeside(work) : openFromWork(id, work.id))}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ x: event.clientX, y: event.clientY, work });
                  }}
                >
                  <WorkCardBody type={paper.blueprintKey} title={link.title} nativeFormat={link.nativeFormat} preview={previewOf(paper)} />
                </button>
                {fixed ? null : (
                  <button type="button" className="work-page-out" aria-label={`Take ${link.title} out of this work`} title="Take out of this work" onClick={() => void links.takeOut(work)}>
                    <Icon name="close" size={13} />
                  </button>
                )}
                <OnlyYou unit={unit} link={link} />
                </div>
              );
            })}
          </div>
        </section>
      ))}
      </div>
      ) : null}

      {done || fixed ? null : <Belongs unit={unit} />}

      {known ? (
        <section className="work-page-known" aria-labelledby={`known-${id}`} data-place-part="known">
          <h2 id={`known-${id}`}>What AI knows about this work</h2>
          <dl>
            {unit.told ? (
              <Known name="Where it stands">
                <dd>
                  <Words value={unit.cardMessage} label="Where it stands" max={240} onSave={(text) => void edit(id, [{ kind: "set_card_message", text }])} />
                </dd>
              </Known>
            ) : null}
            {unit.why ? (
              <Known name="Why it matters">
                <dd>{unit.why}</dd>
              </Known>
            ) : null}
            {unit.openQuestions.length ? (
              <Known name="Still open">
                {unit.openQuestions.map((question) => (
                  <dd key={question}>
                    <span className="min-w-0 flex-1">{question}</span>
                    {fixed ? null : (
                      <button type="button" className="work-page-forget" onClick={() => void edit(id, [{ kind: "resolve_question", text: question }])}>
                        Settled
                      </button>
                    )}
                  </dd>
                ))}
              </Known>
            ) : null}
            {unit.decisions.length ? (
              <Known name={unit.shared ? "Decided" : "You decided"}>
                {unit.decisions.map(({ choice, reason, by }) => (
                  <dd key={choice}>
                    <span className="min-w-0 flex-1">
                      {choice}
                      {reason ? <small>{reason}</small> : null}
                      {by ? <small className="work-page-by">{by}</small> : null}
                    </span>
                    {fixed ? null : (
                      <button type="button" className="work-page-forget" onClick={() => void edit(id, [{ kind: "forget_decision", text: choice }])}>
                        Forget
                      </button>
                    )}
                  </dd>
                ))}
              </Known>
            ) : null}
            {unit.criteria.length ? (
              <Known name="Judged by">
                {unit.criteria.map((each) => (
                  <dd key={each}>{each}</dd>
                ))}
              </Known>
            ) : null}
          </dl>
        </section>
      ) : null}

      {menu ? (
        <DropdownMenu open onOpenChange={(next) => (next ? undefined : setMenu(null))}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden style={{ position: "fixed", left: menu.x, top: menu.y, width: 0, height: 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="w-[216px]" layer="composer-dock">
            <LinkMenu unit={unit} work={menu.work} isOpen={false} onPanel={() => openFromWork(id, menu.work.id)} onShow={onShow} onBeside={onBeside} links={links} />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** One part of what AI knows: its name, then what it holds. */
function Known({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      {children}
    </div>
  );
}

const OFFERED = 6;
/** How alike two artifacts are before one is offered beside the other. */
const ALIKE = 0.6;

/** What else looks like part of it, to tick several of at once. What is turned down does not come back. */
function Belongs({ unit }: { unit: WorkUnitRead }) {
  const links = useLinkEdits(unit);
  const without = useMemo(() => new Set([...unit.links.map((link) => String(link.artifactId)), ...unit.notFor.map(String)]), [unit.links, unit.notFor]);
  // What is close to its main artifact, or to its goal while it holds nothing. Being merely the closest is not enough.
  const lead = facesOf(unit.links, 1).faces[0];
  const related = useRelated(lead ? String(lead.artifactId) : null, { limit: 12 });
  const { found } = useArtifactFinder(lead ? "" : about(unit), without);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const offered = (
    lead
      ? related.results
          .filter((result) => result.kind === "artifact" && result.score >= ALIKE && !without.has(result.itemId))
          .map((result): FoundArtifact => ({ id: result.itemId, title: result.title, typeKey: result.subtype }))
      : found
  ).slice(0, OFFERED);
  if (!offered.length) return null;
  const chosen = offered.filter(({ id }) => ticked.has(id));
  return (
    <section className="work-page-group" aria-label="May belong here too">
      <h2>May belong here too</h2>
      <ul className="work-belongs">
        {offered.map((each) => {
          const look = presentNode(each.typeKey, each.title, each.nativeFormat);
          return (
            <li key={each.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={ticked.has(each.id)}
                className="work-belongs-item"
                onClick={() =>
                  setTicked((now) => {
                    const next = new Set(now);
                    if (!next.delete(each.id)) next.add(each.id);
                    return next;
                  })
                }
              >
                <span aria-hidden className="work-belongs-tick">
                  {ticked.has(each.id) ? <Icon name="check" size={12} /> : null}
                </span>
                <Icon name={look.glyph} size={16} style={{ color: look.color }} />
                <span className="min-w-0 flex-1 truncate">{each.title}</span>
              </button>
              <button type="button" className="work-page-forget" aria-label={`${each.title} does not belong here`} onClick={() => void links.notFor([each.id])}>
                Not this
              </button>
            </li>
          );
        })}
      </ul>
      {chosen.length ? (
        <Button
          variant="primary"
          className="-ml-3 self-start"
          onClick={() => {
            void links.add(chosen.map(foundWork));
            setTicked(new Set());
          }}
        >
          Add {chosen.length === 1 ? chosen[0]!.title : `${chosen.length} artifacts`}
        </Button>
      ) : null}
    </section>
  );
}
