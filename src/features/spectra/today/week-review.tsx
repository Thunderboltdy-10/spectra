"use client";

import { useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { presentNode } from "../artifacts/presentation";
import { openWorkInSide } from "../components/side-open";
import { SuggestionRow } from "../components/suggestion-row";
import { dueSentence, taskInstant } from "../components/task/task-time";
import { continueWork } from "../work-units/open-work";
import { workFailure } from "../work-units/work-unit-model";
import { nextDay, type WeekGoal } from "./daily-brief";
import type { ShownReview } from "./use-daily-brief";

/*
 * The Sunday review (docs/product/HOME.md, "The Sunday review"): over the day
 * on Sunday, and still there on Monday. What the week came to on one side,
 * what the next one is for on the other. A goal taken on becomes a work, so
 * from then it is under Continue like any other. Put away, it is gone until
 * the next Sunday.
 */

const GOAL = presentNode("planner_task");

/** "21 to 27 December", or "28 December to 3 January". */
function weekDates(monday: string) {
  const [from, to] = [monday, nextDay(monday, 6)].map((day) => new Date(`${day}T12:00`)) as [Date, Date];
  const month = (at: Date) => new Intl.DateTimeFormat("en-GB", { month: "long" }).format(at);
  return from.getMonth() === to.getMonth() ? `${from.getDate()} to ${to.getDate()} ${month(to)}` : `${from.getDate()} ${month(from)} to ${to.getDate()} ${month(to)}`;
}

export function WeekReview({ review }: { review: ShownReview }) {
  const take = useMutation(api.dailyBriefs.takeGoal);
  const close = useMutation(api.dailyBriefs.closeReview);
  const [busy, setBusy] = useState<number | null>(null);
  const [away, setAway] = useState(false);
  // On Monday the week it looks back on is the last one, and the next has begun.
  const [monday] = useState(() => new Date().getDay() === 1);
  if (away) return null;

  const putAway = (closed: boolean) => {
    setAway(closed);
    void close({ week: review.week, closed }).catch(() => setAway(!closed));
  };
  const press = async (goal: ShownReview["goals"][number], index: number) => {
    if (busy !== null) return;
    if (goal.taken && goal.workUnitId) return continueWork(goal.workUnitId, "overview");
    const going = goal.workUnitId;
    setBusy(index);
    try {
      const id = await take({ week: review.week, index });
      // A work already going opens where it was left; a new one waits under Continue.
      if (id && going) continueWork(id, "overview");
    } catch (error) {
      toast.error(workFailure(error, "That goal wasn't taken on. Try again."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="week-review-title" className="week-review">
      <div className="week-review-part">
        <div className="week-review-head">
          <h2 id="week-review-title">{monday ? "Last week" : "Your week"}</h2>
          <span>{weekDates(review.week)}</span>
        </div>
        <p className="week-review-done">{review.done}</p>
        {review.made.length ? (
          <ul className="week-review-made" aria-label="What you made">
            {review.made.map((item) => {
              const look = presentNode(item.type, item.title);
              return (
                <li key={item.id}>
                  <button type="button" onClick={() => openWorkInSide(item.id)} style={{ "--type-ink": look.color } as CSSProperties}>
                    <Icon name={look.glyph} size={15} aria-hidden />
                    <span>{item.title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      {review.goals.length ? (
        <div className="week-review-part">
          <div className="week-review-head">
            <h2>{monday ? "This week" : "Next week"}</h2>
            <span>Take on what fits</span>
          </div>
          <ul className="morning-moves">
            {review.goals.map((goal, index) => (
              <SuggestionRow
                key={index}
                look={GOAL}
                title={goal.title}
                why={goal.why}
                busy={busy === index}
                done={Boolean(goal.taken)}
                action={goal.taken ? "Open" : goal.workUnitId ? "Pick up" : "Take it on"}
                onPress={() => void press(goal, index)}
              >
                <GoalDetail goal={goal} />
              </SuggestionRow>
            ))}
          </ul>
        </div>
      ) : null}
      <IconButton icon="close" size="compact" label="Put the review away" className="week-review-close" onClick={() => {
        putAway(true);
        toast.message("Your review is put away.", { action: { label: "Undo", onClick: () => putAway(false) } });
      }} />
    </section>
  );
}

function GoalDetail({ goal }: { goal: WeekGoal }) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const due = goal.dueDay ? dueSentence(taskInstant(goal.dueDay, null, timeZone), true, timeZone) : null;
  if (!due && !goal.first) return null;
  return (
    <p className="week-review-goal">
      {due ? <span>By {due}</span> : null}
      {goal.first ? <span>Start: {goal.first}</span> : null}
    </p>
  );
}
