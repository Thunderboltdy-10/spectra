"use client";

import type { CSSProperties } from "react";
import { Icon } from "@/components/icons";
import type { PresentedWorkType } from "../artifacts/presentation";
import type { WorkPreview } from "../artifacts/work-preview";
import { WorkCardBody, workCardStyle } from "../components/work-card";
import { WorkspaceMotif } from "../organization/workspace-motif";
import { cardLook } from "./setup-picture-look";

/*
 * What a workspace is and what a work is, shown with the things themselves:
 * the Library's own covers, papers and work card, holding a made-up week.
 * Loose papers go each into its workspace; then the two one essay needs come
 * back out of it, into the work. Each plays once, as it is said.
 */

type Paper = { type: PresentedWorkType; title: string; preview: WorkPreview };
const ESSAY: Paper = { type: "document", title: "Sugar tax commentary", preview: { kind: "text", lines: ["In March the government raised the tax on sugary drinks by a third.", "A tax like this moves the supply curve up, and part of it falls on the buyer."] } };
const FIGURES: Paper = { type: "sheets", title: "Price data", preview: { kind: "grid", rows: [["Month", "Price", "Sold"], ["Jan", "1.20", "840"], ["Feb", "1.45", "702"], ["Mar", "1.60", "655"]] } };
const STATEMENT: Paper = { type: "document", title: "Personal statement", preview: { kind: "text", lines: ["The summer I spent counting birds in a wetland, I learnt how slowly good data comes.", "I want to study how places like it recover."] } };

function Loose({ paper, className }: { paper: Paper; className: string }) {
  return (
    <div className={`setup-paper ${className}`} style={workCardStyle(paper.type, null, paper.title)}>
      <WorkCardBody type={paper.type} title={paper.title} preview={paper.preview} />
    </div>
  );
}

function Cover({ name, ink, holds }: { name: string; ink: string; holds: string }) {
  return (
    <div className="workspace-cover" style={{ "--class-ink": ink } as CSSProperties}>
      <WorkspaceMotif id={name} name={name} />
      <span className="workspace-cover-name">{name}</span>
      <span className="workspace-cover-foot">{holds}</span>
    </div>
  );
}

export function WorkspacePicture() {
  return (
    <div className="setup-picture" data-of="workspace" role="img" aria-label="An essay and its figures go into Economics, and a personal statement into University">
      <Loose paper={ESSAY} className="setup-paper--a" />
      <Loose paper={FIGURES} className="setup-paper--b" />
      <Loose paper={STATEMENT} className="setup-paper--c" />
      <div className="setup-covers">
        <Cover name="Economics" ink="var(--hue-blue)" holds="2 artifacts, 3 tasks" />
        <Cover name="University" ink="var(--hue-green)" holds="1 artifact, 2 deadlines" />
      </div>
    </div>
  );
}

export function WorkPicture() {
  return (
    <div className="setup-picture" data-of="work" role="img" aria-label="A work called Economics commentary, with its essay and figures, due on Friday">
      <article className="unit-card" style={{ "--sleeve-a": cardLook(ESSAY.type), "--sleeve-b": cardLook(FIGURES.type) } as CSSProperties}>
        <div className="unit-card-papers" data-count={2}>
          {[ESSAY, FIGURES].map((paper) => (
            <div key={paper.title} className="unit-card-paper" style={workCardStyle(paper.type, null, paper.title)}>
              <WorkCardBody bare type={paper.type} title={paper.title} preview={paper.preview} />
            </div>
          ))}
        </div>
        <span aria-hidden className="unit-card-sleeve" />
        <div className="unit-card-words">
          <h3 className="unit-card-title">Economics commentary</h3>
          <span className="unit-card-due" data-soon="">Friday</span>
          <p className="unit-card-line">
            <span>You finished the introduction. </span>
            <strong>Next: explain the second graph</strong>
          </p>
        </div>
        <div className="unit-card-foot">
          <span className="setup-picture-go">
            <Icon name="play" size={16} />
            Continue
          </span>
        </div>
      </article>
    </div>
  );
}
