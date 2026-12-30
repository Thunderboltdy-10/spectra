"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EditViewButton, EditViewPanel, SectionRows } from "@/components/ui/edit-view";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { LoadingRows } from "@/components/ui/page-state";
import { useDragReorder } from "@/components/ui/use-drag-reorder";
import { tonesFor } from "../../../../../../shared/code-usage";
import { bridgeUnavailableReason } from "../../../bridge/availability";
import { BRIDGE_OUTDATED, bridgePlatform, DEVICES_HREF } from "../../../bridge/client";
import { spectraBus } from "../../../events";
import { computer } from "../afar/computers";
import { awayWords } from "../afar/line";
import { codeStore } from "../store";
import type { CodeWorld } from "../use-code";
import type { CardAction } from "../card-menu";
import { SideButton } from "../project-rail";
import { ProjectCard } from "./project-card";
import type { CodeCard } from "../use-code";
import { useCodeView } from "./code-view";
import { inOrder, UsageOverview, UsageTable, useCodeUsage } from "./usage";

/*
 * The home of Code (docs/workspace/12-code.md): what was used, the projects,
 * and what it was used on, in the order its person likes (Edit view). With no
 * project yet, what to make first.
 */

const SHOWN = 9;
const FIRST = ["Make a snake game", "Build a website for our debate club", "Write a script that renames my photos by date", "Make a quiz app from my biology notes"];

export function CodeHome({ code, menu, onAct }: { code: CodeWorld; menu: ReactNode; onAct: (action: CardAction, card: CodeCard) => void }) {
  const { cards } = code;
  const usage = useCodeUsage(code.here, cards, code.target?.id ?? null);
  const order = useMemo(() => inOrder(cards), [cards]);
  const view = useCodeView();
  const [editing, setEditing] = useState(false);
  const blocks = useDragReorder({ ids: view.sections.map((section) => section.id), onReorder: view.reorder, disabled: !editing, attribute: "data-code-block" });
  const used = usage.hours.length > 0 || usage.computer.on === true;
  const alone = !view.sections.find((section) => section.id === "use")?.shown;
  const sectionOf = (id: string) => {
    if (id === "use") return used || (usage.ready && !cards.length) ? <UsageOverview usage={usage} order={order} /> : null;
    if (id === "models") return usage.summary.models.length || (alone && used) ? <UsageTable usage={usage} alone={alone} /> : null;
    return !code.read ? <LoadingRows count={3} label="Reading your projects" /> : cards.length ? <Projects cards={cards} order={order} onAct={onAct} /> : null;
  };
  return (
    <PageBody className="code-home" data-editing={editing || undefined}>
      <span className="code-home-side"><SideButton /></span>
      <PageHeader
        title="Code"
        accessory={
          <span className="code-home-ways">
            <EditViewButton onOpen={setEditing} block="data-code-block">
              <EditViewPanel
                title="Edit Code"
                detail="Choose what this page shows. Drag a row here, or a section on the page, to move it."
                foot={view.customised ? <button type="button" className="home-edit-quiet" onClick={view.reset}><Icon name="retry" size={13} />As it was at first</button> : undefined}
              >
                <SectionRows sections={view.sections} onReorder={view.reorder} onToggle={view.toggle} />
              </EditViewPanel>
            </EditViewButton>
            {menu}
          </span>
        }
      />
      <ComputerNote code={code} />
      {code.read && !cards.length ? <FirstProject /> : null}
      <div ref={blocks.containerRef as RefObject<HTMLDivElement>} className="code-home-blocks">
        {blocks.order.map((id) => {
          const section = view.sections.find((one) => one.id === id);
          const content = section?.shown ? sectionOf(id) : null;
          if (!section || !content) return null;
          return (
            <div
              key={id}
              className="code-block"
              data-dragging={blocks.draggingId === id || undefined}
              {...(editing ? { ...blocks.itemProps(id), tabIndex: 0, "aria-label": `${section.label}. Drag to move it, or Alt and the arrow keys.` } : { "data-code-block": id })}
            >
              {content}
            </div>
          );
        })}
      </div>
    </PageBody>
  );
}

function Projects({ cards, order, onAct }: { cards: readonly CodeCard[]; order: readonly string[]; onAct: (action: CardAction, card: CodeCard) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? cards : cards.slice(0, SHOWN);
  return (
    <section className="code-projects" aria-labelledby="code-projects" data-spectra-section="projects">
      <h2 id="code-projects" className="code-heading">Projects</h2>
      <ul>{shown.map((card) => <ProjectCard key={card.artifactId} card={card} tone={tonesFor([card.artifactId], order)[0]!} onAct={onAct} />)}</ul>
      {cards.length > SHOWN ? <button type="button" className="code-more" aria-expanded={all} onClick={() => setAll((now) => !now)}>{all ? "Show fewer" : `Show all ${cards.length}`}</button> : null}
    </section>
  );
}

/** What this computer can't do now, and the way to put it right. Everything else on the page goes on. */
function ComputerNote({ code }: { code: CodeWorld }) {
  const reason = bridgeUnavailableReason(code.availability);
  const { nearest } = code;
  if (reason && nearest) {
    // Another computer of theirs does what this device can't.
    if (nearest.phase === "ready" || nearest.phase === "joining") return null;
    return (
      <p className="code-computer-note" role="status">
        <span>{awayWords(nearest.phase, nearest.name)} Small projects run right here, and its folders come back with it.</span>
        {nearest.phase === "old" ? null : <Button size="sm" variant="ghost" onClick={() => computer(nearest.id).retry()}>Try again</Button>}
      </p>
    );
  }
  if (reason && bridgePlatform() === "other")
    return <p className="code-computer-note" role="status"><span>Small projects run right here. For folders, a terminal and Codex or Claude, open Spectra for desktop on your computer: it then works from here too.</span></p>;
  if (reason)
    return <p className="code-computer-note" role="status"><span>Small projects run right here. For folders, a terminal and Codex or Claude, open Spectra on this computer.</span><Button asChild size="sm" variant="ghost"><Link href={DEVICES_HREF}>Go to Computers</Link></Button></p>;
  if (code.here && code.phase === "outdated") return <p className="code-computer-note" role="status"><span>{BRIDGE_OUTDATED}</span><Button asChild size="sm" variant="ghost"><Link href={DEVICES_HREF}>Go to Computers</Link></Button></p>;
  if (code.here && code.phase === "away") return <p className="code-computer-note" role="status"><span>Spectra for desktop isn’t answering. Projects on this computer come back with it.</span><Button size="sm" variant="ghost" onClick={codeStore.retry}>Try again</Button></p>;
  return null;
}

/** Nothing here yet: a few things to say, each a press away from being said. */
function FirstProject() {
  return (
    <section className="code-first" aria-labelledby="code-first">
      <h2 id="code-first">What do you want to make?</h2>
      <p>Say it below. Spectra makes the project, writes the code and runs it for you.</p>
      <ul>
        {FIRST.map((text) => (
          <li key={text}><button type="button" onClick={() => spectraBus.emit("island.compose", { text, send: true })}>{text}</button></li>
        ))}
      </ul>
    </section>
  );
}
