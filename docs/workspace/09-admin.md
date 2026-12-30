# 09 · Admin: Superadmin and School admin

## What the person sees

There are three roles and nothing else: **member** (everyone, students and teachers alike), **school admin** and
**superadmin**. Nobody has rules placed on them. Leading a class or a group is something a person does in a space
(11), not a role. Admins see numbers, never content: no artifact titles, no threads, no mail, nothing anyone made or
wrote.

- **The superadmin** runs Spectra: what it costs, per service, feature, school and person; where it is slow; every
  limit, for everyone, a school or a person, now or until a date; and messages to everyone, a school or a person.
- **A school admin** runs their school: people, groups and leaders, ManageBac and setup, messages to their school, and
  the same statistics for their school, split down to each person.
- **A member** sees none of this. Their own numbers are in Settings › Storage and Settings › Spectra AI.

## One pattern for every admin page

Every number, chart, limit and message has a **scope**: Everyone, a school, or a person. A scope picker sits under the
page title ("Everyone ▾"; the school admin's is fixed to their school, then a person).

**Charts split one level down.** Each chart has a **Split by** checkbox. Unticked, it shows the scope as one series.
Ticked, it splits into the level below: everyone into schools, a school into people. Pressing a series (a school's
line, a person's bar) drills into it, and the scope picker follows; Back returns to the level above with the chart as
it was. Filters sit in one row above the charts: date range (7 days, 28 days, this month, 3 months, custom), role,
class or group, provider, feature. Split views show the top 7 by the chart's measure and "Everyone else", with a table
view listing all.

**Every admin action takes the same scope**: a limit, a message, an upgrade, a pause. "Give 5 GB more storage" on a
person's page applies to that person; on a school's page, to everyone in it.

## Superadmin

Tabs: **Overview**, **Costs**, **Usage**, **Speed**, **Limits**, **Schools**, **Messages**, **Operations**,
**Feedback & requests**, **Audit log**. (Today's Rights & privacy tab goes with the privacy work, below.)

| Tab | Holds |
| --- | --- |
| **Overview** | Who is using Spectra (below), what needs the superadmin (incidents, failed AI runs, ManageBac errors, requests), this month's cost so far and its projection |
| **Costs** | What Spectra costs, measured (06): by service (Convex, AI, R2, Workers, Fly, Vercel, Resend), by feature (editing, sync, AI chat, AI side jobs, mail, calendar), by school and by person. Cost per active person, per day and per month, with the projection to the month's end. AI split into input, output and cached input. The monthly check against the bills, with "Unattributed" |
| **Usage** | What people use: active people, AI use, storage, artifacts made, syncs, emails sent, connections per ability (how many people have files, calendar, mail or tasks connected, never which accounts), New for you cards reached (08) |
| **Speed** | Where Spectra is slow: the Convex functions with the most calls, the most bytes read and written, and the slowest 95th percentile, each with its cost; page timings from sampled page views (load, interaction delay) by page and device class; sync health per provider (pings, batches, errors, retries, waits); the gateway's rooms and bytes |
| **Limits** | Every limit (06) with its default, among them how many helpers work at once in a thread or work (3) and in a project (5), used at once for everybody; and every override: for a school or a person, its value, its end date and who set it. "Add an override": scope, limit, value, until (optional) |
| **Schools** | As today, plus each school's cost per month and per active person |
| **Messages** | As today, with the scope picker: everyone, a school, a person |
| **Operations** | As today: health, queues, the cost canary |
| **Feedback & requests, Audit log** | As today |

### Costs, in detail

- Every figure is measured (06) and shown two ways, with a switch on every chart: **Dollars** and **Amounts** (calls,
  database I/O, CPU time, room minutes, bytes stored, tokens by kind). AI dollars use the cached Artificial Analysis
  prices, with OpenRouter's reported cost as a check. Fixed fees (Vercel, Fly, Workers' base) are shown apart, and
  divided by active people only in "cost per person".
- **Own AI subscriptions** have their own section, never mixed into Spectra's costs: how many people use Codex or
  Claude Code through Spectra, their tokens by model, and what that use would cost Spectra at today's prices.
- **For pricing decisions**: cost per active person as a distribution (median, 90th and 99th percentile, the top
  people), by model, feature and school, month by month; the share of people a monthly price or allowance would cover
  ("At $4 a month, 97% of people cost less"); Spectra-paid against own-subscription use; and the margin at a chosen
  price. Every table exports as CSV.
- A person's cost page shows their month by service and feature, their AI by model, their storage, and how they
  compare with the median. It never shows what they made or said.
- **Projections**: this month's total at the current pace; "at 1,000 people" and "at 10,000 people" from the measured
  cost per active person; and the effect of a limit change ("A $3 allowance would have stopped 2% of people this
  month").
- **Upgrades** are made from here: a person or school above their allowance is listed with "Give more until …" and
  "Raise permanently".

## School admin

Tabs: **Overview**, **People**, **Groups**, **Messages**, **Usage**, **ManageBac**, **Agents**, **School profile**,
**Feedback**, **Activity log**. The School admin is about running the school; its statistics are the superadmin's,
for this school.

| Tab | Holds |
| --- | --- |
| **Overview** | Set up your school (below) while unfinished; Who is using Spectra for the school; what needs the admin (people waiting to join, ManageBac errors, requests from people) |
| **People** | Everyone in the school: name, role, classes, last seen, days active (a strip of the last 28 days), AI use this month as a share of their allowance, artifacts made this month. Each column sorts; filters: role, class or group, "Not seen in 14 days". A page per person with their month and actions: change role (member or school admin), groups, message, suspend, remove. CSV export |
| **Groups** | Classes from ManageBac (as today) and groups the admin makes (clubs, teams, year groups). Each group is a space (11). The admin adds members and **leaders**: a club's student leader, a sports coach. ManageBac teachers lead their classes by themselves |
| **Messages** | As today: to the school, a group or a person |
| **Usage** | The school's statistics with Split by (people), the same charts as the superadmin's Usage, never titles. Limits are shown read-only, with "Ask for more", which sends a request to the superadmin |
| **ManageBac** | As today, plus **Lesson times**: the periods the timetable uses, each with a start and an end, the one thing ManageBac doesn't share (04). School days, holidays and weeks come from ManageBac and are not set here. School calendars below it |
| **Agents** | As today, with "Times used" counting the last 30 days, as its label says |
| **School profile, Feedback, Activity log** | As today |

### Who is using Spectra

The Overview's first section, the same component for the superadmin (everyone, with Split by schools) and the school
admin (their school, with Split by people):

- **Cards**: Online now, Today, This week, Came back, Time each, Waiting to join, Leaders, Answers that worked.
- **Charts**: Day by day (weekends paler), How often people come (Most days, Some days, Rarely, Stopped, Not started),
  What they used this week (share of people per page), Week by week.
- **Classes and groups**: each, busiest first, with the share of its members here this week and its last four weeks.
  Pressing one filters People to it.
- **Getting started**: 08's activation counters: of the people who joined, how many finished setup, added files,
  made something, paired a computer, messaged Spectra, stamped Passport, and came back on day 7 and day 28.
- **What they do**, this month: artifacts made, messages to Spectra, study sessions (flashcard reviews and quiz
  attempts), things shared in classes, assignments handed in.

### What admins see, and what they never see

Admins see counts, times and costs: when someone was here, how much they used, what it cost, how many things they
made. They never see artifact titles or content, threads, messages to Spectra, memory, mail, calendar contents, which
accounts someone connected, search history, or which pages someone opened. Assignments are the only way a leader sees
someone's work, and only when it is handed in (11). Every number on an admin page has a registry id (below), and a
test fails if a query behind an admin page returns a title or content field.

## Set up your school

A new school's Overview starts with this card: the admin's own Finish setup. A progress ring with only the steps that
apply:

1. School profile: name, time zone, email domains, school-year dates.
2. People: connect ManageBac, or import a CSV (name, email, role, classes).
3. Groups and leaders, if the school has clubs or teams.
4. **Allow outside apps in Google**, when the school uses Google Workspace and some people can't connect (03): the
   steps for IT, with a screenshot each (Google Admin › Security › Access and data control › API controls › Manage
   third-party app access › add Spectra by its client ID, with a Copy button › Trusted). Re-checked every three months.
5. **Allow Spectra in Microsoft**, when the school uses Microsoft 365: one button opens Microsoft's admin consent page;
   on return the school records the tenant. The tenant experiment (WORKSPACE) decides whether this step is required
   or optional.
6. School calendars: paste .ics links with school events; each becomes **School · Calendar**, a layer every
   member sees and can hide (04).

Google and Microsoft give no way to read whether IT did their part, so their state comes from results: "Not needed
yet", "Working: 84 people connected", or "Some people can't connect" when the provider's error is seen. Members who
hit that error get the plain message of 03, and admins get one gathered Needs you row ("6 people couldn't connect
Google · See the steps for IT").

## The registry and the fixes

Every admin number takes an id from `metric-registry.ts`, with its measure, unit, source (Cloudflare telemetry, a
Convex total) and the date it was first measured. Before that date, or with no data, the card shows "Not measured
yet", never "0". A test fails on unused entries and on cards without an id.

| Where | Today | Fix |
| --- | --- | --- |
| `schoolUsage` and the platform totals in `convex/administration.ts` | Every meter starts at 0, so unmeasured ones show "0 B" | Return nothing before a meter's first-measured date; numbers move to the telemetry store (06) |
| `metric-registry.ts` | 27 definitions, 9 used. The `platform.*` ones are used nowhere, and cards pass free-text labels | Every admin number takes a registry id |
| `AgentsSurface`, `agentGovernance` | "Times used · This month" sums every day of `agentUsageAggregates` | Read the last 30 days through `by_agent_day`; label "In the last 30 days" |
| Superadmin limit editor | Per school only; offers files sent, previews and live editing, which nothing enforces; AI in tokens | The Limits tab: AI in dollars and storage as hard limits, automation budgets, at three scopes with end dates |
| Overview "AI used this month" | Shows tokens | AI use as dollars for the superadmin, as a share of allowance for the school admin and members |
| "Kept in Spectra" tasks | Counts `planner_task` artifacts | Counts task rows (04) |

## Where the data lives

| What | Where |
| --- | --- |
| Usage, costs, timings per person, function, school and day | Cloudflare: Analytics Engine (3 months) and D1 daily totals (13 months), written by the telemetry Worker (06) |
| AI use this month per person | `aiUsageMonth` (new) in Convex, one row per person per month, for the allowance check; own-subscription use in separate fields |
| Model prices | `modelPrices` (new): Artificial Analysis prices per model and day, cached by a daily job, 13 months |
| Limits and overrides | `limitOverrides` (new): scope (everyone, school, person), limit, value, until, set by, set at. Read once per check through an index on scope; the defaults live in code |
| Groups and leaders | Spaces and their memberships (11), with the role leader or member |
| Timetable settings | `schoolDays` (04) |
| Google and Microsoft setup state | `schoolIntegrations`, which already holds ManageBac, gains kinds `google_workspace` and `microsoft_365` |
| School calendars | `calendarLayers` with a school owner, plus `outsideItems` (04) |

Admin pages read Cloudflare's numbers with a short-lived read token issued by Convex to admins only, so viewing a
dashboard costs no Convex reads beyond the token.

## Later: privacy and security

Not part of this plan, and not worked on in its phases: data processing agreements, sub-processor lists, data
regions, safeguarding procedures, parents' pages, and security reviews. Spectra keeps what it has today (sealed
tokens, sign-in, the audit log). When this work starts it gets its own plan file.

## Edge cases

- **A person in two schools**: each school sees their numbers with that school's context. Days active is presence,
  the same in both. Their AI allowance is one, for the person.
- **A person who leaves a school**: they leave People (an "Ended" filter shows them for 30 days). Their telemetry
  stays in the school's totals.
- **An override whose date passes**: it ends by itself at midnight in the school's time zone; the Limits tab keeps it
  in "Ended" for 30 days.
- **Two overrides for one person** (a school one and a personal one): the most specific wins, and the person's page
  says which applies.
- **A school with no ManageBac**: groups are made by hand or by CSV; everything else works.

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Three roles; leading is per space | WORKSPACE decision 29 | None expected |
| Admins see numbers, never titles or content | WORKSPACE decision 30 | None expected |
| Every chart splits one level down with one checkbox; every action takes a scope | WORKSPACE decision 30 | None expected |
| The superadmin sets limits; the school admin sees them and asks for more | Limits cost Spectra money | Schools paying for their own allowances |
| Costs measured, not estimated | WORKSPACE decision 27 | None expected |
| Dashboards read Cloudflare, not Convex | Telemetry must stay cheap (06) | None expected |
| Unmeasured meters show empty, never 0 | Telling the truth beats looking complete | None expected |
| Privacy and security work is later | Pablo's brief | Pablo starting it |

## Done when

- The superadmin's Costs tab shows a day's cost by service, feature, school and person, in dollars and in amounts,
  and the monthly check is within 5% of the bills.
- Own-subscription use appears only in its own section, with its would-be cost, and never in Spectra's totals.
- Every chart's Split by and drill-down work from everyone to a school to a person and back, with the chart as it was.
- An override "+$3 of AI for one person until Friday" applies at once and ends by itself.
- A school admin sees their school's statistics split by person, and no admin query returns a title.
- No admin card shows "0" for an unmeasured meter.
- The axe pass reports no serious issue on the admin pages.
