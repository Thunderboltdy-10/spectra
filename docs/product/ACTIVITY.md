# Your activity

Profile › Your activity (`/profile/activity`). How much Spectra was used, what came of it and when the person was here. Only
they see it. It says how much and when, never what anything was about.

## What the person sees

- **Tokens, first and largest.** One number for all of Spectra over the last 7, 30 or 90 days, and the chart shared with
  [Code](../workspace/12-code.md): a colour for **Threads**, **Works**, **Code**, **Helpers** and **In the background** (the brief,
  schedules, Passport, writing help and what Spectra does by itself). A part keeps its colour in every span. What was used
  before parts were counted is one quiet colour, "Everything else".
- **Four numbers for the same days:** works finished, works going on now, artifacts made, helpers started.
- **What you've made:** every artifact so far as spines on a shelf, in the colour of its kind, with a count for each kind.
  Up to 96 there is one spine for each; after that the shelf is shared out by how many there are.
- **Days here:** the last 26 weeks, deeper the more hours of the day Spectra was in use, with the longest run of days.
- **Time of day:** how many days they were here at each hour, and the three hours they are here most once there is enough.

Not on it: the latest artifacts, requests, and whether an answer finished.

## Where the numbers come from

The page reads a few small rows. It never reads the work itself.

| Number | Kept in | Counted when |
| --- | --- | --- |
| Tokens by hour, model and part | `aiUsageDays` (the same as Code's), 100 days | An AI call ends (`convex/aiCost.ts`); `usagePart` in `shared/code-usage.ts` says which part |
| Hours here, artifacts made, helpers started | `activityMonths`, a row for each month | The first use in an hour (`convex/activity.ts`), an artifact is there for the first time (`convex/orgTreeShared.ts`), a helper begins (`convex/workChats.ts`) |
| When counting began | `activityStarts` | The first use after this was made |
| Works | The works themselves and `finishedWorks`, as on Passport | |

- **From before.** The days someone was here and the artifacts they made are read in once, a page at a time, when counting
  begins. Tokens, hours and helpers weren't kept, so they start from a date, and the page says it: "Counted since 29 December".
- **Artifacts made** leaves out what comes in by itself (the timetable, tasks, files from a computer or a drive). A visual
  counts apart from a code project. Deleting one later doesn't change what was made.
- **Clocks.** Counts are kept in UTC hours and laid on the clock of the computer the page is read on, so a day is that
  person's day.
- Deleting the account deletes the counts (`convex/accountErasure.ts`).

## In the code

`profile/activity-page.tsx` draws it, `profile/activity-model.ts` works out what is drawn, `shared/activity-counts.ts` holds
the rules of counting, `convex/activityCounts.ts` keeps and reads the counts, and `components/charts/touching-bars.tsx` is the
chart.
