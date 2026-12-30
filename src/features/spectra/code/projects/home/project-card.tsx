"use client";

import Link from "next/link";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { formatRelativeTime } from "../../../components/spectra-view-model";
import { projectHref } from "../available";
import { cardMenu, type CardAction } from "../card-menu";
import { goWithinCode } from "../go-within";
import { appWords, useRunApp } from "../run-app";
import type { CodeCard } from "../use-code";
import { ProjectPicture } from "./project-picture";

/** What a project is, in a word or two. */
export function kindOf(card: CodeCard) {
  if (card.away) return `On ${card.away}`;
  const kind = card.projectId ? card.about?.kind || card.look?.language || "Project" : card.placed ? "Project" : "Runs in the browser";
  const language = card.projectId ? card.look?.language : null;
  return language && !kind.includes(language) && !/app$|server$|site$/i.test(kind) ? `${kind} in ${language}` : kind;
}

export function ProjectCard({ card, tone, onAct }: { card: CodeCard; /** Its colour among the eight, the same as in the chart. */ tone: number; onAct: (action: CardAction, card: CodeCard) => void }) {
  const run = useRunApp(card);
  const state = card.working ? (card.helpers ? `Working, with ${card.helpers} ${card.helpers === 1 ? "helper" : "helpers"}` : "Working") : run.live ? appWords(card.app) : null;
  return (
    <li className="code-card" data-running={run.live || undefined} data-working={card.working || undefined} data-away={card.away ? "" : undefined}>
      <ProjectPicture card={card} look={card.look ?? undefined} tone={tone} />
      <div className="code-card-head">
        <Link href={projectHref(card.artifactId)} className="code-card-link" prefetch={false} onClick={(event) => {
          // In a tab of its own it stays a link like any other.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          goWithinCode(projectHref(card.artifactId));
        }}>
          <h3>{card.title}</h3>
        </Link>
        <span className="code-card-acts">
          {run.live ? <IconButton icon="stop" size="compact" label={`Stop ${card.title}`} disabled={run.busy} onClick={() => void run.stop()} />
            : run.startable ? <IconButton icon="play" size="compact" label={`Start ${card.title}`} disabled={run.busy} onClick={() => void run.start()} /> : null}
          <OverflowMenu label={`More for ${card.title}`} size={28} items={cardMenu(card)} onSelect={(key) => onAct(key, card)} />
        </span>
      </div>
      <p className="code-card-about">
        {state ? <span className="code-card-state"><i aria-hidden />{state}</span> : <span>{kindOf(card)}</span>}
        <span className="code-card-when">{formatRelativeTime(card.changedAt)}</span>
      </p>
      {card.last ? <p className="code-card-last">{card.last}</p> : null}
      {card.repository ? <p className="code-card-repo" title={card.repository.name}><Icon name="github" size={13} />{card.repository.name.split("/")[1]}</p> : null}
    </li>
  );
}
