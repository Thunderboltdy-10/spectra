# AI usage, pass of 23 December 2026 (area `ai`)

Status: done, except the edits under "Needs the main session".

## Changed

- Prompt caching (`ai/harness/prompt.ts`, `run.ts`, `loop.ts`, `model.ts`): the shared prompt and the 44 tools stay the same bytes for everyone and carry an explicit cache mark; what changes (time, page, workspace) goes after the history, a later change goes in as a note. Before: 3 to 4% of a run's first call came from the cache (491 local Bedrock calls), because the environment sat inside the system prompt and OpenAI's implicit mode only reads when a request starts with a whole earlier one. A provider that refuses the marks (400) is asked again without them and not marked again.
- Long silent thinking (`model.ts`, `openrouter-stream.ts`): a stream that sends signs of life is not taken for dead (`SILENT_THINKING_MS`), so a paid answer is not thrown away and asked again.
- Loops (`loop.ts`): the same failing call stops at 5, the same result at 15, 15 failed turns in a row end the run with an answer. Counts start again when the person writes. A message sent during the last budgeted turn is answered (it was dropped).
- Compaction (`compaction.ts`): starts at 260,000 tokens at the latest (past 272,000 OpenAI charges double); one long request is summarised too (only the turns before it were); a summary that failed is not paid again until the transcript grew by a tenth. The window lookup has a 5 s limit.
- Hand-off (`run/harness/attempt.ts`): the saved state always fits its row, in bytes; a worker whose progress can't be saved stops with "Try again" instead of handing on.
- What is counted (`run-usage.ts`, `side-usage.ts`, `convex/aiCost.ts`, `convex/spectraRuns.ts` reportUsage): cache writes at 1.25x, stopped streams by an estimate, web searches with their model and fee, every worker of a long run, the title, notes and history fold after the reply, and side work (brief, mail sorting, quiz marking, agent bench, builder, suggestions, checks, "tell Memory"). `admitSideWork` counts side work as it begins (600 an hour per person, only against scripts), because parallel requests all passed before the first cost was known; field `side` on `spectraRunAdmissions` in `convex/schema.ts`; used by `convex/agents.ts` and `convex/quizPractice.ts`.
- Agent checks (`agents/evaluate/checks.ts`, `convex/agents.ts` beginEvalRun): 90 s per call, everything settled within 250 s, five at a time (three before), one run of checks at a time per agent.
- Morning brief (`today/brief-server.ts`, `convex/dailyBriefs.ts` claim): no second round when no route reaches the model; an earlier day waits an hour after a later one was claimed.
- Mail sorting (`api/spectra/mail/sort`): stops when the month's AI is used, `maxDuration` 60.
- Long messages (`run/runtime.ts`, `convex/spectraRuns.ts` beginRun, `convex/spectraHarness.ts`): kept whole up to 60,000 characters (12,000 before, 8,000 for a message sent while Spectra works).
- Reflection after a reply (`attempt.ts`): ran for no production run, because every one is "scheduled"; now left out only for runs a schedule started. About 2,000 tokens, $0.0002 a run. To undo: put `!params.scheduled` back.
- Docs: `docs/ai/HARNESS.md`, `docs/workspace/06-data.md` ("AI").

## Model calls

| Call | Starts | Model | Retries / time | In the allowance |
| --- | --- | --- | --- | --- |
| Run turn | Message, answer, retry | Main, or own subscription | Provider retries, then fallback; 90 s stall; 20 min and 200 turns | Yes; now also each hand-off, stopped streams |
| Title, compaction, history fold, notes | With or after a run | Main, lowest reasoning | Once; 45 s for notes | Now yes |
| Web search | Tool | Search model | 60 s; 1, 2 or 5 a run by mode | Now yes (was priced at 0) |
| Morning brief | Once a day, rests for idle people | Daily | 2 tries, 1 when unreachable | Now yes, never blocked by it |
| Mail sorting | New mail, when switched on | Daily | Once | Now yes |
| Quiz marking, bench, builder, suggestions | A press | Main | Provider retries | Now yes |
| Agent checks | A press | Main and judge | 2 routes, 90 s each, 250 s in all | Now yes |
| Embeddings | Changed text only (digest) | Embedding | 6 attempts with back-off | No, cents |

## Not changed, and why

- Embeddings are not in the allowance (cents). Two tabs can sort the same mail twice (about $0.0005).
- An answer or a hand-off doesn't check the allowance again: a conversation in progress finishes its answer (06-data.md).
- The builder's "next" step uses Spectra's model even when the person chose a subscription. Maybe on purpose, for speed.
- Dictation is the browser's own. The assistant links (MCP) call no model themselves; their edits go through run admission.
- A run's Convex action waits for the whole run (backend helper's file, being edited).

## What an eval should confirm (paid, not run)

1. Share of cached tokens on the first call of a run, across runs and across people.
2. Answer quality with the environment after the history.
3. Runs that think silently for more than 90 s finish.
4. A run past 260,000 tokens goes on well after its summary.
5. Notes written after a reply are worth keeping.

## Needs the main session

- `src/features/spectra/commands/ai-reach.ts`, SERVER_PLUMBING, next to `spectraRuns:heartbeat`:
  `"spectraRuns:reportUsage": "Spectra's own run machinery.",`
  `"aiCost:recordSideWork": "Spectra's own count of AI use.",`
  `"aiCost:beginSideWork": "Spectra's own count of AI use.",`
  Until then `command-parity.test.ts` fails for these three names.
- Deploy Convex before or with the app. An app ahead of Convex works, but counts nothing of the new kinds.
