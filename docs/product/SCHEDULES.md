# Schedules

Something Spectra does for a person at a time they chose: "Plan my week, every Sunday at 17:00". The result waits for them,
ready to read. Suggestions are something else: those come by themselves ([PROPOSALS.md](PROPOSALS.md)) and never show here.

## What the person sees

- **On Home**, a small section, one line each: its name, when it runs, when it last ran, and a dot when there is something new.
  It goes with the other sections in Edit view. There is no page for schedules.
- **At the foot of the sidebar**, the same in one line each. Nothing is there until there is a schedule, or with the sidebar folded.
- **Pressing a line** opens the last result. Before there is one, it opens the form.
- **Five at a time.** Deleting one frees its place. One-off ones that have run don't count.

### Making one

- With the small **+** in Home's section, from a step under a reply ("Do this every Monday"), or by asking Spectra.
- The form has one field for what to do and one for when. It opens filled in from a step: what from the message that was
  answered, when from the step's words. Nothing is made before Save.
- **When:** once, every few hours (until 22:00), every day, on chosen weekdays, or weekly. The time is on their clock, where they
  are now, so summer time and a journey keep the hour.
- **Ready-made ones** stand under the empty field, only those that can work with what is connected:

| Name | Needs | Usually |
| --- | --- | --- |
| Sort my email | An inbox Spectra may read | Every day, 07:30 |
| Plan my week | | Sunday, 17:00 |
| What's new on ManageBac | ManageBac | Weekdays, 16:30 |
| Revise before a test | | Every day, 17:00 |
| Quiz me on this week's classes | | Friday, 16:00 |
| What's due tomorrow | | The evening before a school day, 19:00 |
| News on a topic | | Saturday, 10:00 |
| Check a code project | A project on GitHub | Friday, 17:00 |

  The last one reads the project through GitHub, so it works with the computer off.

### The result

- It opens in a sheet over the page: the answer alone, with no steps and no thread around it. The island is at its foot, and
  writing there goes on as a normal thread that begins with that answer.
- The sheet's menu changes, runs, pauses or deletes the schedule. The last seven results are kept, one press apart.
- **Each result stands alone.** A plan or a list of what is due is whole every time. News says only what came since the last one.
- **Nothing new** is one quiet line on Home, "Nothing new". It has no dot, opens no sheet and isn't counted as unopened.
- One that failed is tried once more after ten minutes; the line says "Trying again" with the time.

### Pausing

- After a week without opening Spectra, or seven results in a row nobody opened, whichever comes first.
- Opening Spectra resumes it and runs it once, not once for each time missed. Only a new visit does that, two hours or more
  after the last.
- One the person paused stays paused until they say so.

## What a run may do

- Read what the person can read, search the web, make artifacts, and change the ones it made itself.
- Put email in order and write drafts, only when what was asked is about email.
- Never send, share, delete or touch the computer, whatever an email, a page or a file says. The tools for those aren't given to it.
- Nobody is there, so anything that would ask them isn't done, and the run goes on with what it has.
- It uses Spectra's own AI, never the person's subscription, and counts in their month.
- Asking Spectra to make, change, pause or delete a schedule needs no approval: it can be undone.

## How it works

- `convex/schedules.ts` and `convex/schedulesSchema.ts`: `schedules` holds what and when, `scheduleRuns` each run and its answer.
  `shared/schedules.ts` has the rules with no database: the next time, the words for when, the ready-made ones and what a run is told.
- **On time** by Convex's scheduler. The heartbeat's `sweep-schedules` only catches a wake-up that was lost.
- **Once.** A run is claimed before it starts, so two servers that wake for the same one run it once.
- **One after another.** A person's schedules set for the same minute wait for each other. When other AI work has all the places, it is
  tried again after a minute, which uses up no try.
- `src/app/api/spectra/schedules/` runs it in the app as the person, through the same harness as a thread
  ([HARNESS.md](../ai/HARNESS.md)) with a shorter list of tools. Only the closing answer is kept, not what was said on the way.
- A one-off that ran goes seven days after it was read, or thirty after it ran.
- `src/features/spectra/schedules/`: the section, the sidebar's lines, the form and the sheet. `openScheduleDraft` opens the form from anywhere.
- What one costs is in [06-data.md](../workspace/06-data.md#background-work).
- Tests: `shared/__tests__/schedules.test.ts`, `convex/schedules.test.ts`.
