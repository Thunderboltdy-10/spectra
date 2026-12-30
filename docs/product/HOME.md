# Home

Home is where a thread starts, with the student's day over it. It has no search box or composer of its own: the island
is open at the foot of the screen, everything new starts from it, and a thread started or opened here takes the page in
its place.

From the top:

1. **The greeting,** with one plain sentence about the day: what Spectra is working on, classes left today, and what
   is due next (`today-model.ts`).
2. **The morning brief** (below).
3. **Suggestions and the week,** side by side: the day's moves on the left, a desk calendar on the right. Late and
   unplanned tasks are counted beside it. With a panel open they stay side by side, in a tighter form. The first day
   with something left on it is the large one, always named ("Tomorrow"), and days with more on them are wider. **+**
   adds to a day, what the student added can be dragged to another day, and a press opens the Calendar.
4. **Continue:** the works in progress, each with where it stopped, its papers, **Continue work** and Other ideas. The latest
   artifacts and the threads still going can be added from Edit view. News and setup always show when there are any.
   Something Spectra proposes stands among these works as one more of them ([PROPOSALS.md](PROPOSALS.md)).
5. **Schedules:** what Spectra does for them at set times, one line each, with a small **+**. A press opens the last result over
   the page ([SCHEDULES.md](SCHEDULES.md)).

## The Sunday review

On Sunday a sheet opens over the day: **Your week**, what they got done, and **Next week**, two or three goals. It does
not replace the day's suggestions. They stay under it, at most three that day, chosen as small ways to begin.

- **What it says:** the week in two or three sentences, up to four things made in it, each one press from open, and the
  goals. A goal is a result to reach by the end of the week, not a task: what, why, by when and where to start.
- **Taking one on** makes it a work ([WORK.md](WORK.md)) with its day, its next step and the artifacts it goes on from,
  so it is under Continue from then. A goal about a work already going picks that work up instead. Nothing is made for
  a goal nobody takes on.
- **When:** it is part of Sunday's brief, written in the same single call. It stays through Monday, headed Last week
  and This week, for whoever wasn't here on Sunday; when Sunday had no brief, Monday's writes it. The cross puts it
  away until the next one. It goes with "Your day" in Edit view. Whoever joined in the week's last two days, or after
  it, gets none: there is no week of theirs to look back on.
- **How:** `shared/week-review.ts` says which week a day reviews. `dailyBriefs.review` keeps it across Monday's claim.
  Without the model it is written from the lists: what was finished, what was worked on and what is due.

## The morning brief

The brief is waiting when the student wakes: a sun rising over the time they wake, yesterday in a few lines, and the
day's few moves, each one press away. It is written once a day. It cannot be written again; tomorrow brings the next.

- **What it says:**
  - **Yesterday:** two or three sentences about the threads and works the student touched.
  - **For today:** four or five moves, most useful first. The brief does the work where it can rather than only
    pointing at it. Each move is one of five kinds:
    - **Make it:** Spectra makes a work for what is coming, such as a quiz to revise for a test. The request goes to
      the island and is sent at once.
    - **Add task:** a task the student does not have yet, with every detail filled in: title, notes, a dated and timed
      slot, an estimate and the steps. One press adds it as a planner task and opens it in the Side.
    - **Open task:** a late task or one due soon, which opens the task.
    - **Open:** an unfinished work to pick up, which opens it in the Side.
    - **Ask:** a question worth asking Spectra, asked at once.
  - **Where Spectra does it:** a move that is part of a work still going is said in that work's chat, where everything
    about it is known. Any other starts a thread. Either way it is sent with the press, never left in the field.
  - A move that was made or added shows as done for the rest of the day, and an added task opens from it.
- **Memory:** the brief reads what Spectra remembers about the student (about, preferences, topic summaries and the
  latest topics in full), and memory wins over the lists. A task the student said is done, handed in, cancelled or
  not theirs is never suggested; the brief names it under `settled`, and Home leaves it out of the greeting line, the
  week and the brief's rows that day. Notes brought from another AI are read as background that may be dated.
- **Wake-up time:** set in Settings → Your day (07:00 by default), where the brief can also be turned off. Home keeps
  it as a schedule (`briefSchedules`) in the student's time zone.
- **When it is written:** a heartbeat job (`dispatch-morning-briefs`, every ten minutes, started only when one is
  due) puts each brief that is due in the background queue half an hour before the student wakes
  ([06-data.md](../workspace/06-data.md#background-work)). It is written as the student, so it reads only what they may read: threads,
  works, the calendar and school tasks. If the scheduled write could not run (the student had no active session, or
  the scheduler is not set up), Home asks for the brief the first time it opens after the wake-up time.
- **Before the first one:** Setup shows Home with an example morning (`today/morning-example.tsx`), said to be one, at the time being chosen.
- **Model:** the route asks the model once, at `medium` reasoning. It uses `SPECTRA_DAILY_MODEL_ID` when that is set,
  and the primary model otherwise. Moves that name an id not in the context, or a draft without a title, are dropped.
- **Storage:** `dailyBriefs` holds one row per account, for the current day only. The next day's claim replaces it,
  so yesterday's brief is never kept. The claim lets one writer through. A failed brief is tried again after fifteen
  minutes.
