---
name: feedback
description: Turn Pablo's feedback notes, pasted in the same message (bullet points of issues, bugs, polish and feature ideas, any length or format), into an investigated checklist in FEEDBACK.md, then implement, verify, test, commit and push. Use when the user invokes /feedback or pastes a batch of feedback bullets to act on.
---

# Feedback → fixes

Pablo pastes his notes in the message that invokes this skill. Your job: understand what each one *really* means, track it so nothing is lost, build it well, prove it works, ship it. No difficulty ratings, no sorting — but spend effort where the impact is.

## 0. The checklist file

`FEEDBACK.md` in the Spectra root (gitignored). **Do not read it at the start** — it holds an old run's tasks, which are not yours. Overwrite it from scratch with this run's checklist.

It exists only so you remember the plan and what is done. Keep it simple — one entry per task, written out as fully as needed, and a single checkbox:

```markdown
- [ ] <the issue, expansion or implementation, described in full: what is actually wrong or wanted, where, and what the change is>
- [ ] <next task>

## For the end
- <a decision, blocker, or verification gap to mention in the final report>
```

Track extra fixes and improvements in the same checklist as the original feedback. The "For the end" section holds context for the final report. No other sections, steps or evidence. Tick a box once that task is implemented and verified.

**After any context compaction during this run, re-read `FEEDBACK.md` before continuing.**

## 1. Interpret (the most important step)

- Investigate **every** note in the code and, where useful, the running app. A short note is a clear observation, not a small fix — find the root cause and the real scope.
- One note may become several tasks; several notes may collapse into one. Nothing mentioned may be dropped.
- Add issues and concrete improvements you discover while investigating or implementing as tasks, then complete them in the same run without asking Pablo to approve each one.
- Notes that hedge ("might already have", "unsure if possible", "need to check what happens when…") are tasks too: find out, fix what's broken, and report the finding under "For the end" if nothing needs building or it isn't feasible.
- Large features (a new flow, a redesign) get split into as many boxes as needed so progress survives compaction.
- Do not use sub-agents unless the user explicitly asks for them.

**Stop here** if Pablo asked only for the checklist/plan.

**Unclear points or real choices:** if an original feedback item needs a decision only Pablo can make, ask about that item and continue with independent tasks. For each question, explain the situation, your recommended solution, and the trade-offs. Use your judgment for implementation choices and improvements you discover.

## 2. Implement

- Load `/frontend-design:frontend-design` before any work touching UI or UX (any of it). Load the `bridge` skill if anything under `bridge/` changes.
- Before each change, check its reach: shared components, callers, Convex schema/functions, Bridge contract, other surfaces showing the same thing. Broad changes get designed for all their consumers, not patched at one site.
- Questions that come up mid-implementation: take the safest reasonable path, keep going, and note it under "For the end". Don't stop.
- If you find a better way to achieve the requested outcome, implement and verify it. Record any material departure from the requested approach under "For the end".

## 3. Verify (proportional, never assumed)

- Run the app with the `spectra-local` config in `.claude/launch.json` (or `npm run local:start`). It must use the **local Convex** backend from the local stack — never the hosted deployment.
- Always test as **Pablo's school test account** (the one instance 8 is set up with), using a persistent playwright-cli session so the sign-in is kept (`playwright-cli -s=spectra open http://localhost:3000 --persistent`). If it's logged out, sign in on the local app with the browser's saved autocomplete for that account.
- Changes that shape the app (flows, shared components, data, layout, behaviour across pages): verify thoroughly with `/playwright-cli` — walk the real flow end to end, take lots of screenshots (states, narrow width, dark mode where relevant), look at each one, check the console.
- Small, local changes (copy, a spacing tweak, an icon): one screenshot is enough. Don't burn time here.
- Flows that are hard to reach but important (onboarding/setup on an account that already finished it, first-run states, error states, sync edge cases): force them — reset the relevant flag or data on a local test account, or temporarily trigger the state — verify, then restore. Difficulty to reach is not a reason to skip something that matters. Only less important flows that need a very specific sequence can go untested, and then say so.
- Never claim something works without having seen it work. If verification fails, fix and re-verify. If something can't be verified here (needs Office, a Mac, a second device, a live service), note it under "For the end".
- Screenshots go under `.shots/feedback/` (gitignored).

## 4. Finish

1. Every box is ticked, or you say why not.
2. Run `npm run test:run` and `npx tsc --noEmit` (plus `cargo test` in `bridge/` if Bridge changed). Fix what you broke; report pre-existing failures rather than hiding them.
3. If clean: stage only the files this run changed (not unrelated working-tree changes), commit with a plain descriptive message and **no Co-Authored-By line**, push.
4. Final report — clear and scannable, in this order, skipping any part that is empty:
   1. **Needs your attention:** blockers, problems, and decisions for Pablo.
   2. **Not verified:** each change that wasn't checked in the app, and why (trivial, needs a specific sequence, needs another device/service). Make missing testing obvious.
   3. **Extras implemented:** fixes and improvements discovered and completed during the run, including any material departures from the requested approach.
   4. **Done:** a brief list of what changed, plus the test/typecheck result and the commit.
