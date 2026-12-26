"use client";

import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import type { LibraryCard } from "@/features/spectra/agents/agent-library-entry";
import { AgentShelfCard, MakeAgentCard } from "@/features/spectra/agents/agent-shelf-card";
import type { Subject } from "../film/subjects";
import { useNow, type Playhead } from "./playhead";

/*
 * The app's Agents page and the question that makes a new one, with this
 * student's agents on it.
 */

const noop = () => undefined;
const card = (id: string, title: string, summary: string): LibraryCard => ({ id, section: "yours", title, summary, subject: "", capabilities: [], owner: { name: "Henry" }, updatedAt: 0, releaseNumber: 1 });
/** Ids chosen for the glyph and ink the app draws from them. */
const IDS = { reader: "agent-1", quiz: "agent-2", planner: "agent-3", examiner: "agent-4", made: "agent-6" };

export function AgentsPage({ subject, head }: { subject: Subject; head: Playhead }) {
  const view = useNow(head, (now) => now.agents);
  const told = useNow(head, (now) => now.told);
  const files = useNow(head, (now) => now.files);
  const { reader, made } = subject.agents;
  const cards = [
    card(IDS.reader, reader.name, reader.line),
    card(IDS.quiz, "Quiz master", "Asks you questions on a topic until you know it."),
    card(IDS.planner, "Revision planner", "Turns what is due into a plan for the days before it."),
    card(IDS.examiner, "Examiner", "Sets exam questions and marks your answers."),
  ];
  if (view === "make")
    return (
      <div className="ap-page wk-make" style={{ "--ap-ink": "var(--ink-violet)", "--ap-fill": "var(--hue-violet)" } as CSSProperties}>
        <div className="ap-main">
          <div className="ap-top"><span className="ap-back"><Icon name="chevronLeft" size={15} />Agents</span></div>
          <section className="ap-question">
            <p className="ap-question-step">Question 1</p>
            <h2 className="ap-question-prompt">What should it do for you?</h2>
            <p className="ap-question-detail">Say it the way you would to a colleague taking it over: what you give it, and what you want back.</p>
            <textarea className="ap-field" rows={4} readOnly value={made.told.slice(0, told)} aria-label="What it should do" data-k="told" />
            <div className="ap-extras">
              {files ? <ul className="ap-chips">{made.files.slice(0, files).map((file) => <li key={file}><Icon name="attach" size={12} /><span>{file}</span></li>)}</ul> : null}
              <div className="ap-extras-row">
                <span className="ap-quiet"><Icon name="edit" size={14} />Add a note</span>
                <span className="ap-quiet"><Icon name="attach" size={14} />Attach a file</span>
              </div>
            </div>
            <footer className="ap-question-foot">
              <span className="flex-1" />
              <Button variant="primary" size="md" disabled={told < 10} data-k="told-go">Continue</Button>
            </footer>
          </section>
        </div>
      </div>
    );
  return (
    <div className="h-full overflow-hidden">
      <PageBody className="max-w-[1320px]" section="list">
        <PageHeader title="Agents" />
        <section className="as-section">
          <header className="as-section-head"><h2>Yours</h2></header>
          <ul className="as-shelf">
            {view === "made" ? <AgentShelfCard card={card(IDS.made, made.name, made.line)} onOpen={noop} onUse={noop} /> : null}
            {cards.map((each) => <AgentShelfCard key={each.id} card={each} onOpen={noop} onUse={noop} />)}
            <MakeAgentCard busy={false} onMake={noop} />
          </ul>
        </section>
      </PageBody>
    </div>
  );
}
