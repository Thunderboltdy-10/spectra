"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon, type IconName } from "@/components/icons";
import { FinishRing } from "../onboarding/first-run-cards";
import type { SchoolAdministrationOverview } from "./api";

/*
 * Set up your school (docs/workspace/09-admin.md): the school admin's own
 * Finish setup, on the Overview while it is unfinished. Each step is done by
 * what the school has (a profile, people, groups, calendars), not by a click,
 * and pressing one opens the tab where it is done. Google and Microsoft steps
 * wait for their backends (10-sequence.md, "Left for later").
 */

type Step = { id: string; title: string; detail: string; glyph: IconName; done: boolean; go: () => void };

const HIDE_KEY = "spectra.schoolSetup.hidden";

export function SchoolSetupCard({
  data,
  operator,
  onTab,
}: {
  data: SchoolAdministrationOverview;
  operator: boolean;
  onTab: (tab: "profile" | "people" | "groups" | "integrations") => void;
}) {
  const calendars = useQuery(api.calendarLayers.schoolCalendars, operator ? "skip" : {});
  const [hidden, setHidden] = useState(true);
  const key = `${HIDE_KEY}:${data.school.schoolId}`;
  useEffect(() => setHidden(window.localStorage.getItem(key) === "1"), [key]);

  const school = data.school;
  const steps: Step[] = [
    {
      id: "profile",
      title: "School profile",
      detail: "Name, time zone, email domains and the school year",
      glyph: "school",
      done: Boolean(school.verifiedDomains.length && school.academicYearStart && school.academicYearEnd),
      go: () => onTab("profile"),
    },
    {
      id: "people",
      title: "Bring in people",
      detail: data.integration ? "Invite anyone ManageBac doesn’t bring" : "Connect ManageBac, or invite people by email",
      glyph: "people",
      done: Boolean(data.integration) || data.metrics.members > 1 || data.metrics.invitations > 0,
      go: () => onTab(data.integration ? "people" : "integrations"),
    },
    {
      id: "groups",
      title: "Groups and leaders",
      detail: "Clubs, teams and year groups, if the school has them",
      glyph: "agents",
      done: data.metrics.groups > 0,
      go: () => onTab("groups"),
    },
    {
      id: "calendars",
      title: "School calendars",
      detail: "Term dates and events, in everyone’s Calendar",
      glyph: "calendar",
      done: Boolean(calendars?.length),
      go: () => onTab("integrations"),
    },
  ];

  const done = steps.filter((step) => step.done).length;
  if (operator || calendars === undefined || hidden || done === steps.length) return null;

  return (
    <section className="finish-card school-setup" aria-labelledby="school-setup-title">
      <header className="finish-card-head">
        <FinishRing done={done} total={steps.length} />
        <div className="min-w-0 flex-1">
          <h2 id="school-setup-title">Set up your school</h2>
          <p>Each step opens where it’s done.</p>
        </div>
        <button
          type="button"
          className="finish-hide"
          onClick={() => {
            window.localStorage.setItem(key, "1");
            setHidden(true);
          }}
        >
          Hide
        </button>
      </header>
      <ol className="finish-items">
        {steps.map((step) => (
          <SetupRow key={step.id} step={step} />
        ))}
      </ol>
    </section>
  );
}

function SetupRow({ step }: { step: Step }): ReactNode {
  return (
    <li className="finish-item" data-done={step.done || undefined}>
      <button type="button" onClick={step.go} disabled={step.done} aria-label={step.done ? `${step.title}, done` : step.title}>
        <span className="finish-item-mark" aria-hidden>
          <Icon name={step.glyph} size={15} className="finish-item-glyph" />
          <Icon name="check" size={14} className="finish-item-check" />
        </span>
        <span className="finish-item-title">
          {step.title}
          <small className="school-setup-detail">{step.detail}</small>
        </span>
        {step.done ? null : <Icon name="arrowRight" size={13} className="finish-item-go" />}
      </button>
    </li>
  );
}
