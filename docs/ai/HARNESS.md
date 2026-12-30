# Spectra AI harness

This is the binding design for how Spectra's AI works. Read it before you touch anything under
`src/app/api/spectra/run/`, `src/features/spectra/ai/`, the tool registry, the chat thread or the island.

## What we are building

Spectra AI should work the way Claude Code works, because that architecture is what current models are trained for:

- one model in one loop;
- the model calls tools, reads their results, checks its own work and calls more tools until it is done;
- it then replies.

"Hello" is one model call. A twelve-slide deck is fifty tool calls. The harness never decides which of the two a
request is; the model does.

Spectra AI is a colleague with hands on everything in Spectra:

- every artifact;
- the library;
- the calendar;
- settings;
- connections;
- Bridge;
- ManageBac;
- the user's past conversations.

If the user can do it, the AI can do it.

## Principles

1. **The model drives.**
   - There is no intake classifier, no mandatory plan stage, no keyword routing and no fixed sequence of stages.
   - A request goes straight to the model with the full tool set.
   - The model answers, asks or acts. A simple message ends in one call.
2. **Act, then report.**
   - Tools take effect immediately and return what actually happened.
   - The model writes its final words after the work, so the reply can only describe real results.
   - There is no "proposed, not yet saved".
3. **Tool errors are information, not failure.**
   - Every tool returns something the model can read: a success with a readback of the new state, or a precise error
     saying what was wrong and how to fix it. The model then recovers.
   - A run fails only when neither of the two model providers can be reached after retries. Every other path ends in a
     reply.
4. **Never constrain the model.**
   - Which model answers is decided in one place ([Which model answers](#which-model-answers)); the OpenRouter model, its
     provider and reasoning come only from the environment (`src/features/spectra/ai/model-config.ts`).
   - No truncated context.
   - No finish-only modes that reject work.
   - No refusals added by the harness.
5. **Parity with the user.** The AI uses the same command registry as the UI buttons and the command bar (see
   [Capability parity](#capability-parity)). A new feature is reachable by the AI the day it ships.
6. **Context is curated, not dumped.**
   - A brief system prompt.
   - Skills loaded on demand.
   - Search instead of preloading.
   - Only this thread's history.

## The loop

```text
context = shared prompt and skill index + this thread (compacted if long) + environment block + the new message
repeat:
  stream the model's response, with all tools available
    text deltas stream into the thread as they arrive
    tool calls are collected (a turn can hold several)
  if the turn has no tool calls: the run is done
  run the tool calls:
    independent calls run in parallel
    writes to the same artifact run in order
  append every result to the context
  if the context is near the model's limit: compact (see Compaction)
```

**User input mid-run.**

- The user can send a message while a run is working. It joins the next turn, exactly as in Claude Code.
- The user can stop a run. Stopping ends the current tool call cleanly and keeps everything already done.

**When nobody is there.** A schedule's run ([SCHEDULES.md](../product/SCHEDULES.md)) uses this same loop with Spectra's own model and a
shorter list of tools: it can't send, share, delete or reach a computer. Whatever would ask the person is not done, and the model
is told so and goes on (`nobodyThere`). Only what the run closes with is kept as its answer.

**Budgets.**

- Budgets protect time and money. They never change behaviour mid-task:
  - a wall-clock limit per run, about 20 minutes;
  - a model-turn limit, about 200.
- When a budget runs out, the model gets one last turn that says so. It then tells the user what is done and what is
  left.
- **The stall detector.** A model stream that sends nothing (no text, reasoning, tool call or retry) for 90 seconds
  stops the run with "Spectra stopped because it wasn't making progress" and **Retry** (`STALL_LIMIT_MS` in
  `harness/loop.ts`). A running tool has its own limit, five minutes, after which it becomes a tool error.
- **Repeats.** If the same call with the same arguments returns the same result three times in a row, the next result
  says so plainly, and the model decides what to do. A call that failed five times with the same error is not run
  again. The same result fifteen times, or fifteen turns in a row where nothing worked, ends the run like a spent
  budget: one last turn that says what is done and what is left. A message or an answer from the person starts these
  counts again, and a message that arrives during the last turn gets a budget of its own.
- A model that thinks without sending anything readable shows signs of life on the stream. It gets four minutes
  (`SILENT_THINKING_MS`) before the stall detector counts: stopping it would pay for the thinking and ask again.

**Durability.**

- A run survives a page reload, a closed tab and a server restart.
- Its state is checkpointed at tool boundaries, keeping the existing Convex runs, leases and receipts.
- Bookkeeping must be light:
  - about one Convex write per tool call;
  - streamed text coalesced into flushes about every 250 ms.
- Bookkeeping can never fail a run. A failed bookkeeping write is retried in the background while the loop continues.
  The 1-second mutation timeouts seen in live verification came from per-stage writes and must not return.
- One exception: a worker hands a long run on only when its progress was saved. From an older save the next worker
  would do the same work again, without end. The saved state is cut to fit its row (900,000 bytes), oldest tool
  results first.

**Reasoning.** Turns use the reasoning level from the environment. Reasoning text is never shown raw. The user sees
progress captions instead (see [Progress captions](#progress-captions)).

## Runtimes

- A run uses the person's runtime: their own Codex or Claude Code through Spectra Bridge, or Spectra's model. The
  tools, prompt and permissions are the same on each.
- **One protocol above every AI.** `harness/answering.ts` holds one adapter per AI, and the run, the threads, the works,
  the projects and the helpers never ask which one it is. An adapter says what it is able to do (`aiOf`: its window,
  whether it has tools of its own for files, whose plan pays) and hands back one shape: a call for the next turn, its
  budgets, what it remembers, what to keep, stop. `__tests__/one-protocol.test.ts` runs the same behaviours against
  all three. A new AI is a new adapter and a line in those tests.
- **Codex and Claude keep the thread's conversation themselves** (`session-runtime.ts`, `shared/agent-session.ts`,
  [12-code.md](../workspace/12-code.md#one-connection)). Bridge holds the program open and numbers what it says; a run
  attaches "after n", so a request that ends early misses nothing. Their system text is written once, with the first
  message: the time, the open page and anything else that changes goes with each message.
- **Files and commands** are not there to begin with. When work needs them, `open_code` opens a project by name or makes
  a new one, and the same conversation goes on with the program's own tools in that folder. The guide for working there is
  the `code` skill: a thread that begins with a project has it from the start, any other loads it. Spectra's own model
  can't reach a computer; `open_code` offers one press to go on with Codex or Claude instead.
- **Around a project** ([12-code.md](../workspace/12-code.md)): `code_project` starts, shows and stops its app, sets how it
  starts, makes a branch, commits, and brings a helper's copy back in. `github` works with its repository; making something
  public, merging, deleting a branch online and writing over what is there are asked every time. `read_code_project` only
  reads from GitHub, so a schedule can use it with every computer off.
- **Undo reaches the project's files**: when a run left any file other than it found it, its Undo points at the thread
  (`folder-undo.ts`) and puts the files back on the computer. With that computer away nothing at all is undone.
- **Who answers** is worked out before each run from the person's choice ([Which models there are](#which-models-there-are)),
  and a run can go on with another one in the middle ([When a limit is reached](#when-a-limit-is-reached)).
- Work that runs on a schedule always uses Spectra's model.
- **Thinking** defaults to Medium; side calls (titles, compaction, captions) run at the lowest level.

### Which models there are

`shared/models.ts` and `shared/model-families.ts` are plain functions, the same for the page, Convex, the app server and
the AI's own tools, so nobody is told anything else than what will happen.

- **A choice is one short text**: `spectra`, `claude`, `claude:opus` (always the newest Opus), `claude/claude-opus-5-5`
  (that one and no other, because the person named it), each with a thinking level behind `@` if one was chosen for it.
  Settings keep `ai.models` (main, helpers, simple, atLimit); a chat keeps its own `models` and follows Settings in what
  it doesn't say. Older rows are read, never written.
- **What an account may use** comes from Claude Code and Codex themselves, kept in `aiStandings` (`convex/aiModels.ts`) with
  what is left of each window. What no program says (which family is strong, which is cheap, which one a person means who
  only names the maker) is the list of families. It ships with the code, and `aiModels:putFamilies` puts a newer one on
  the server without a release; one that isn't whole, or is older, is left alone.
- **`choiceFor`** says which model a chat, a helper or a simple helper is on. **`answerOrder`** says who may answer, first to
  last. **`decideChange`** in `shared/model-switch.ts` says what a change needs: nothing, another setting in the same
  conversation, or a new conversation with a handover.

### Changing hands

- **From the next message.** An answer being written keeps its model, unless the person chose *Switch now*
  (`setModels {now}`): it breaks off, what was done stands, and the next worker goes on from there as the same reply.
- **Another model or level of the same maker** goes on in the same conversation; the program is told the new setting.
- **Each AI keeps its own conversation in the chat.** One that comes back is told only what was said since it last spoke.
- **Broken off in the middle of a sentence** the reply goes on in that sentence: a word that may be half there is taken
  off, and whoever goes on is given the last words that stand (`goOnInside`). Half a
  code block or half a drawing is taken out of the reply, and whoever goes on writes it again whole (`BLOCK_AGAIN`).
- **The thread knows it**: every reply has `answeredBy` and `moves` (from, to, why, until, and where in the words), and
  the page draws the line from that ([07](../workspace/07-ai.md#choosing-who-answers)).

### The handover

What an AI is told that wasn't here, or whose conversation is gone (`harness/handover.ts`). At most a third of what it can
take in, and never over 60,000 tokens:

- The thread's notes, the first request, and the newest turns whole. Of the one that only half fits, its beginning and its
  end.
- What is left out is named by its id. `read_thread` reads any message whole, and with `steps` what was done for a reply,
  whichever AI wrote it.
- What another AI thought on the way to its three newest replies, as far as the person could see it too, goes along as a
  note. Its real reasoning can't be handed on, and Spectra AI has none to show.
- It is marked as what was said before. The person's new message is never shortened.

### When a limit is reached

`harness/who-answers.ts` goes along the order; nothing is said or done twice.

1. The next model down of the same maker, in the same conversation. When the whole plan is used up, this step is skipped.
2. The person's own order (Settings, "When a limit is reached"), each with its next ones down. In a code project only those
   with tools for its files.
3. Nobody: the answer stops where it is, is kept, and says until when. `limitWaits` holds it, and **Go on at 20:00** lets it go
   on by itself at that moment, once (`convex/limitWaits.ts`, `convex/runsGoOn.ts`).

What is known to be used up is left out before a run starts, so nothing is asked of it. The chat keeps its own choice: the
first message after the reset is with that one again. Anything else that stops an AI (signed out, closed, silent) gets one
quiet second try, except a refusal, and then goes the same way with its reason.

**To see it on your own computer** without using anything up: `.spectra-local/limits.json`, described in
`harness/pretend-limit.ts`. It works in named chats only, and a production build doesn't have it.

### Which model answers

People and the AI itself know one name: **Spectra AI**. Behind it are two makers, and `backendFor` in
`harness/backends.ts` says which one a job uses.

| Job | Model | How |
| --- | --- | --- |
| `answer`: threads, helpers, schedules, runs of agents, marking a quiz, building an agent | Claude Haiku 5.5 (`claude-haiku-5-5`) | Anthropic's Messages API through its own SDK (`harness/anthropic.ts`), adaptive thinking, the person's level as effort |
| `small`: titles, compaction notes, and what runs in the background without anybody asking (sorting mail and its draft replies, the morning brief, looking ahead) | `SPECTRA_MODEL_ID` (today GPT-6 Luna) | OpenRouter (`harness/model.ts`) |

- Without `ANTHROPIC_API_KEY` OpenRouter answers everything. With the key, the next answer uses it; there is no switch.
- `harness/spectra-caller.ts` gives the loop the same turn whichever one answered. Tools are sent with eager input
  streaming, so a call's arguments arrive as they were written: the loop checks them, and arguments that aren't JSON or
  don't fit are refused with a reason, never repaired.
- Tools, instructions and history are each in a fixed order, with cache marks after the instructions and on the last
  three messages.
- A prompt over 100,000 tokens costs five times as much for the whole request (`longPromptPrice` in `shared/ai-price.ts`).
  Compaction stays where it is. Only a kept talk that long that has been quiet for five minutes, so that nothing of it
  is cached any more, starts again from the thread's words.
- **The names stay inside.** No chip, trace, error, export, tool result, prompt or query a browser gets says which model
  or maker answered (`messageWithoutModels` and `withoutModels` in `convex/spectraRunProjection.ts`;
  `__tests__/one-name.test.ts` guards it). The prompt says it is Spectra AI and that it isn't told more; asked, it says
  so, and it names or denies no model. A person's own Codex or Claude keeps its name. The privacy notice names the
  companies, because it has to.

### When it can't answer

The first model is left alone for a while, OpenRouter answers, and nothing is said to the person.

- **What counts** (`reasonOf` in `harness/anthropic.ts`, read from the error's type and code, never its words): no
  credit, a spending limit, a key it doesn't take, too many requests, overloaded or down. Requests it doesn't take count
  when there are three in ten minutes. An answer it declines goes to the other model once and counts for nothing.
- **For how long** (`shared/model-backend.ts`): from a minute (busy, down) or 15 to 30 minutes (credit, limit, key), doubled with
  each failure up to 15 or 60 minutes, and never less than it asks for. One row in Convex (`modelBackends`,
  `convex/modelBackends.ts`) holds that for every server. When the time is over, one request tries it and the others wait
  for how that goes. A new key is tried at once.
- **In the middle of an answer** what was streamed for the unfinished turn is taken back and only that turn is asked
  again. Tools that ran are not run again: their results are in the transcript. The run then stays with the other model
  to its end.
- **Who sees it**: platform operators, in the admin console's emergency stop section, with the reason, since when, and
  **Try now** for after the credit is topped up.
- Spectra never buys credit. Auto-reload is a setting of the Claude Console and stays off
  ([RUNBOOK](../RUNBOOK.md#credit-for-spectra-ai)).

### The kept talk

Claude's thinking comes with a signature that is only good for the exact conversation it was made in. So a thread's
conversation is also kept as it was sent (`harness/talk.ts`), and only ever grows at the end.

- The next message goes on from it: what the thread says since is added, also answers the other model gave, results that
  came later, and only what changed in the environment.
- It starts again from the thread's own words when the instructions or tools changed (the reasoning is dropped, the words
  stay), when it reached the compaction limit, after a rewind, and when it can't be read. Nothing is lost then but the
  reasoning.
- Should a kept conversation be refused all the same, that request is asked again without the reasoning.
- **Where**: `spectraTalks` in Convex, compressed and locked by the app server with a key derived from the master key, bound to its
  thread. Convex can't read it and no browser gets it. It goes with the thread, a rewind, the account and the school,
  and 30 days after its last message.

## Context

### System prompt

The system prompt is short (aim for under 1,500 words) and written in exactly the voice Spectra should answer in,
because models copy the tone of their system prompt. Every sentence must earn its place.

It covers:

- who Spectra is and who it is working with (students and teachers, their school, their subjects);
- how it works:
  - it acts directly;
  - every change can be undone;
  - it asks only for actions that cannot be undone or that change settings;
- how the harness works: tools, skills, artifacts, questions to the user, widgets;
- how to write replies: brief, warm and specific, with no filler. It never narrates its plan ("I will now…") and never
  restates what the artifact card already shows;
- taste: what good work looks like here.

It is not a list of past bugs. Invariants belong in tool code, where they can be enforced, not in prose the model may
skim. The user reviews the system prompt before launch.

### Environment block

The environment block is built before the first turn. Between the model's turns the run re-reads what can change
under it without the person sending a message (today the desktop app's state, at most once a minute,
`environmentRefresher` in `run/harness/environment.ts`) and rebuilds the block when it changed. A new message from the
person starts a new run, which builds it afresh.

**Where it stands decides what a turn costs.** A provider charges a tenth for the part of a request it has seen
before, counted from the first byte. So what is the same for everyone comes first (the tools, the shared prompt, the
skill index), then the thread, then the environment block, right before the new message. When the environment changes
during a run, the change is added as a note at the end and the block stays as it was. OpenAI models get explicit
cache marks on the shared part and on the last messages of the history (`withCacheMarks` in `harness/model.ts`); the
end of each request is kept without one. Never put a time, an id or anything about the person into the shared part, and never change the
order of the tools during a run: `prompt-cache.test.ts` reads the requests as they are sent.

It is small and factual:

- the date, time and timezone;
- the user: name, role and school; their subjects, taken from the classes in their Library, and their language, from
  the account's locale, each only when it exists (most accounts have neither today);
- the current page;
- the app index: every page the person can use, one line each, with what is new for 14 days after it ships (the App
  Map, `appIndex`; about 1,500 tokens at most). `describe_app` gives a page's sections and actions on demand;
- one line naming what is open (each artifact's id, type and title), with no outlines;
- for each item the user pointed at or has open, its short stored summary and what it is about, when it has them;
- the user's current selection, only when there is one;
- the items the user referenced with @ in this message, each with its id, type and title;
- Bridge status;
- the user's spaces they can write in (their classes and projects, most active first, titles and place ids) and
  the one this conversation is filed in, so new work is filed with its class: `create_artifact` takes a `placeId`,
  and `manage_conversation` moves a conversation when the user asks;
- a one-line summary of the permission settings.

Nothing else is injected. Summaries are limited to the items pointed at or open; earlier versions put summaries of
everything on screen into context, and it confused the model whenever the request was about something else. The model finds what the user means with `search` and reads it
with `read_artifact`. Search is fast enough that this costs less than a wrong guess.

The UI never shows which artifacts Spectra "focused". There are no context chips. The only explicit pointer is an @
reference the user types.

### Thread history

- Only this thread's history is included.
- Other threads, artifacts and school data are reached through the search and read tools, never merged into context
  implicitly. Merging them is how LV-063 answered an older WW1 request instead of the open document.

### Compaction

The same whichever AI answers (`harness/compaction.ts`). There is no setting for it and no fold by number of messages.

- A conversation folds at **260,000 tokens** by our estimate, or at 80% of a smaller window (`compactAt`). Past
  272,000 OpenAI charges double, and every later turn sends it all again.
- In a run, the same model writes a structured summary: what the person wants, decisions made, artifacts touched with
  their ids, and what is still open. It takes the place of the older turns; recent turns stay word for word, and so does
  the request the run is about. A summary that fails is not asked for again before the transcript has grown by a tenth.
- Between runs, an ordinary thread folds the same way: what is over the limit goes into its notes, and the newest
  quarter stays word for word (`threadRoom`, `threadFold`). It is cut where a message of the person begins another run.
- Codex and Claude fold their own conversation, at the limit they are given when they start (`compactAt` in
  `shared/agent-session.ts`).
- The thread shows a quiet divider, "Earlier messages summarised", that expands to the summary. Nothing is silently
  truncated.

**What is read.** A long thread isn't read whole on every turn. Once 40 messages stand one by one, all but the newest 12
are written down in rows of up to 200,000 characters (`spectraThreadHistory`, `convex/threadHistory.ts`). A turn reads
those rows and the few messages after them.

**A plan's Claude at rest.** A cached conversation costs a tenth to send, and the cache of a Claude plan lasts an hour.
Where a conversation over 175,000 tokens has been quiet for 50 minutes, Bridge has it summed up while that is still
cheap: once per quiet spell, and never while something runs or waits. Tidying costs about as much as 42,000 fresh tokens;
sending it again uncached costs 220,000 to 350,000. It pays from about one return in five. It isn't done with an API key,
whose cache lasts minutes, nor for Codex, whose cache time isn't known, nor for Spectra's own model, whose threads
carry only words and stay far below that.

### A main chat

A work and a code project have one main chat for as long as they last ([WORK.md](../product/WORK.md#one-chat)), so it
can't carry everything said in it. It keeps the newest 4,000 tokens or so and folds the rest from 11,500 (`MAIN_CHAT`).
A run in it starts from:

1. the record, read fresh (goal, decisions, next step, due day, artifacts with ids);
2. its notes: under 500 words on what still matters and isn't in the record or an artifact;
3. the last messages, word for word;
4. the names of its earlier chats and of its helpers.

With Codex or Claude the program's own conversation goes on while it is short. When it is nearly full, has been summed up
by its program, or is over 175,000 tokens and has been quiet for an hour, the next message starts a fresh one from those
four (`beginsAfresh`). Older messages are looked up with `search` and `read_thread`. The chat is told to keep the record
current with `works`, since that is what the next run starts from.

### Helpers

A thread, a work's main chat and a project's main chat can each give a separate job to a helper: a run of its own, in a
thread of its own, with the job, the record and the artifacts it may change. It
doesn't see the chat, but the chat can hand it messages word for word (`last`, `find`). In a project it reaches the
project's files and record like the main chat does. `convex/helpers.ts` keeps the rules, whatever the model was told:

- **At once**: 3 in a thread or a work, 5 in a project, and the platform admin changes both (Limits). Only helpers that
  are running count. One that waits for an answer, is back or is weeks old takes no place, and there is no total.
- **One more waits its turn** and starts by itself when a place comes free, also when a helper died. Nothing is refused.
- **A helper never guesses.** What it can't find it asks with `ask_chat` and stops there, which frees its place. The
  chat answers (`helpers`, `answer`) or asks the person, and the same helper goes on with all it had.
- **Leave is the person's.** When a helper needs permission, its question stands at the foot of the chat with its
  answers, and the chat's AI can't give it. What was allowed for the chat holds for its helpers.
- **Which AI**: the one set for helpers, to begin with the chat's own. `simple` is for plain gathering and sorting, and takes
  the cheap model. `model` names another. Another maker's only when the person named it (in the request, or their words in
  `asked`) or set it so, and in a project one that changes files must have tools for them. Its model is kept on its
  thread, and it reports back the same way whoever it is.
- No helper has helpers. An artifact given to one is left alone by the chat and the others until it is back.

A name already known is the same helper again, with what it learned. Its report is kept in the chat as a folded message,
and reaches an answer that is being written in the middle of it. A chat at rest goes on by itself from a report it wanted
back (`then`) or a question. `helpers.helping` gives the chat who runs, who waits for a place and who waits for an
answer, with each one's latest step. Helper threads are left out of thread lists, thread search and the island.

### Agents

The user's own agents (built in the Agents editor) are listed for the model in a short index: id, title and a one-line
description (its routing description or purpose, a few requests it takes and what it is not for).

- **Only ready agents are offered.** An agent with under 80 characters of instructions or no stated purpose is still
  blank: it runs only when the user picks it.
- **Few, by meaning.** Up to five ready agents are offered as they are. With more, the request is searched by meaning
  (`semantic:search`, agents are indexed works) and only the agents it matches, best first, are offered, at most five.
  A long list never tempts the model into using an agent for everything.
- **Auto (the default).** The model decides. When a request is squarely what an agent is for, it calls `hand_off`,
  which loads that agent's instructions and carries on with the same request as that agent. Most requests need no
  agent. A hand-off can happen at any turn of a thread and as often as the work moves: to another agent, or back to
  Spectra (`to: "spectra"`). The system prompt is unchanged by a hand-off (the agent's instructions arrive as the
  tool's result), so the prompt cache holds. Each hand-off shows in the thread and the island's edge takes the new
  agent's hue. A thread keeps the agent it last used.
- **Spectra's own agents** (`shared/agents/builtin.ts`) sit beside the user's, each with a fixed hue; their
  instructions are not editable. Spectra itself has no hue: the island's ordinary edge is Spectra's. Memory (violet)
  reads and keeps notes and is the agent a new thread on `/profile` starts with. Marker (green) marks quiz answers,
  with a marker per class that knows the course's command terms. A class's Marker is offered only when its class is named,
  or it is clearly nearer than the Marker for anything (`agents.ts`).
- **Chosen by the user.** The island's agent switch (see [ISLAND.md](../design/ISLAND.md#the-agent-switch)) sends an
  explicit agent id with the message. The run loads that agent from the start and does not route elsewhere. The choice
  stays with the thread until the user switches back to Auto.

### Attachments

Files attached to a message are uploaded first, then passed to the run as references. A message sent while a run is
waiting or working, attachments included, joins that run instead of starting a new one.

A PDF, Word, Excel or PowerPoint file is read on the device it is sent from (`compute/files/read-on-device.ts`), so a
damaged or locked one says so on its chip, and its words travel with it and are kept with the file for 14 days. An SVG
goes as its words with a picture of how it looks. A file that arrives without its words (from mail, Drive, a school,
ChatGPT), or that `read_attachment` opens in full, is read by the same code in a process of its own
(`compute/files/read-apart.ts`, see "Files the server opens").

### Memory

- Run memory is plain files in Convex (`convex/spectraMemory.ts`): no embeddings. The older embedded memory
  (`convex/memoryEmbeddings.ts`) serves retrieval elsewhere and is not what runs read.
- Notes are files: about, preferences and topics. Each topic says when it is read: always, in its places, or when
  asked for. About, preferences and always-read topics go into every run; each file has a size it should stay under,
  and the profile shows how much is read before every message against the guide
  (`MEMORY_ALWAYS_GUIDE_CHARS`). There is no cap on how many topics there are.
- The model sees a short index of what it remembers about the user and reads or writes details with tools.
- **Spectra is one workspace.** Every AI that works for the person reads these notes: runs, the morning brief and
  quiz marking. When the person says where a piece of work stands (done, handed in, cancelled, moved, not theirs), the
  run notes it and so does the reflection after the conversation, even for a short message. The next morning's brief
  stops suggesting it, and Home stops counting it as due (`settled`, see [HOME.md](../product/HOME.md)).
- **Reflection.** After a reply, one small call decides what is worth keeping and writes it as Spectra
  (`source: "spectra"`). It is left out when the run wrote notes itself, for a few words of small talk, and for a run a
  schedule started. What the person writes on the profile is theirs (`source: "you"`).
- **Passport.** On the profile, the person brings what another AI knows about them: a prompt for everything it knows,
  a prompt for one project, or the ChatGPT or Claude export (parsed in the browser, the largest conversations
  suggested). The answer goes to the Memory agent as a text file on a new thread marked `passport`, which gets the
  larger budget (45 minutes, 400 turns) on every attempt. Memory reads the whole file, writes notes with
  `source: "passport"`, and with `bring_conversation` brings up to twelve past conversations as threads of their own
  (`importedFrom`, a summary at a light or full weight), placed in a class or project when one fits.
- `read_memory` opens one of the notes files (about, preferences, a topic). `update_memory` adds to, edits or
  removes a note at the narrowest scope the person meant; it is a `write` and never asks. Run undo reaches
  notes too: what the run wrote to the memory files goes back, newest first (`reverseMemory` in
  `convex/spectraRunUndo.ts`). Clearing every memory and memory settings stay
  the user's.

## Tools

Every tool the model is offered, generated from the tool registry (`buildHarnessTools` in `tools/index.ts`).
`check:harness-doc` fails when this table is stale; `npm run docs:harness-tools` rewrites it. A tool appears only
where the backend offers it (`view_board`, `view_pages`, `add_picture`, `read_attachment`, `run_python`, `hand_off`; `bring_conversation` only on a
passport thread). The class is the permission class (see [Permissions](#permissions)); "By call" tools take theirs
from what each call does.

<!-- generated:tools (npm run docs:harness-tools) -->

| Tool | Class | Does |
| --- | --- | --- |
| `create_artifact` | Change | Create a new artifact in the user's library. |
| `edit_artifact` | Change | Change an existing artifact with a list of operations, applied in order. |
| `read_artifact` | Read | Read an artifact in its authoring format: a document as Markdown, slides as an outline, a workbook as a grid with formulas, a board as nodes and edges, cards and questions as numbered lists, code with line numbers. |
| `add_picture` | Change | Put one or more pictures into an existing document, presentation or whiteboard. |
| `view_board` | Read | Look at a whiteboard as a picture: a page as the board shows it, handwriting, ink marks, highlights, arrows, shapes, notes and printouts included. |
| `list_library` | Read | List the user's artifacts and files, newest first: titles, types, ids and where each lives. |
| `search` | Read | Search indexed content by meaning and words: artifact (down to a slide, section, sheet range or card), conversations, calendar items, school records and memory. |
| `read_thread` | Read | Read earlier messages of this conversation (or another, by threadId) when the context above leaves them out: messageId reads one whole message (from a search result or a list of what was left out), and with steps what was done for that reply, whichever AI wrote it: each step, how it went, and the end of what it printed; before or after (a message id) read the messages older or newer than it, and query finds the passage that best matches, by meaning and words. |
| `read_attachment` | Read | Open a file the user attached earlier in this conversation (an image, PDF or document), by its file id or name. |
| `read_comments` | Read | Read the comment threads on an artifact: each comment's id, author, where it is anchored, whether it is resolved, and its replies. |
| `web_search` | Read | Search the web for current or specialist information. |
| `view_pages` | Read | Look at slides, or the pages of a document, spreadsheet, quiz or deck of cards, as pictures: just as the user sees them, with pictures, graphs and embeds. |
| `run_python` | Read | Run Python 3 to calculate, analyse data or draw a graph, then use what it prints. |
| `export_artifact` | By call | Turn the user's artifacts into a file they can hand in, send or open elsewhere, or print them. |
| `read_calendar` | Read | Read the user's calendar between two dates: school deadlines, classes, personal events, tasks (Google Tasks and To Do among them) and scheduled work blocks, with their ids and what is done. |
| `read_school_data` | Read | Read the user's school records synced from ManageBac: upcoming deadlines, class resources, the timetable, classes, past tasks (the archive, by class and term), grades with feedback, or CAS (experiences, learning outcomes, reflections). |
| `read_syllabus` | Read | Read an IB course: Spectra's compact summary and the official IB guide's own text (syllabus with every sub-topic, papers, internal assessment, marking criteria and command terms). |
| `load_skill` | Read | Load a skill: the craft guide for a kind of artifact, with the authoring format for artifact types. |
| `describe_app` | Read | Describe a part of Spectra from its App Map: a page id from the index (such as library or settings), a section as page#section, an object type (such as artifact or event) or an action's command id. |
| `read_memory` | Read | Open one of your longer notes about the user, by the topic slug listed in the environment. |
| `update_memory` | Change | Change your notes about the user. |
| `ask_user` | Read | Ask a question the user explicitly requests, or one needed to proceed (which of two similar items, a missing choice that changes the result). |
| `update_todos` | Read | Keep a short visible to-do list for work with three or more steps. |
| `show_widget` | Read | Show an interactive HTML or SVG visual inline in the conversation: a slider demo, a small simulation, a calculator, a chart, a labelled diagram. |
| `change_settings` | By call | Change the user's Spectra settings. |
| `calendar` | By call | Change the user's calendar. |
| `mail` | By call | Write an email for the user, or put their received email in order. |
| `organize_library` | By call | Organize the library: create_folder {name, destinationId?}, create_space {name, destinationId?}, rename {targetIds: [one id], name} (folders, artifacts and spaces), move {targetIds, destinationId}, link {targetIds, destinationId} (adds a shortcut without moving; what you move into a folder shared with others stays the user's alone until they share it there), pin and unpin {targetIds: [one id]}. |
| `tray` | By call | The tray: what the user is gathering before deciding what to do with it. |
| `works` | By call | Works: what the user is trying to finish (an essay, a test to be ready for, a project), each with its goal, next step, due day and the artifacts it needs. |
| `propose` | By call | Draw something you would make or tidy, on your own initiative, before it exists: it shows under your reply and waits on Home and in their Library, with Accept and Decline, and nothing changes until they accept. |
| `restore_from_trash` | By call | Bring library items back from the Trash to where they were, with any desktop files they had. |
| `save_version` | By call | Save a named version of an artifact: a checkpoint the user can return to from its history. |
| `show_work` | By call | Place an artifact live in your reply, where the user can use it without leaving the conversation: flashcards they turn, a quiz they answer, slides they step through, a sheet or document they read. |
| `manage_conversation` | By call | Rename, pin, unpin, archive or restore a conversation in the user's chat list, or file it in one of the user's spaces. |
| `move_to_trash` | By call | Move library items (artifact, folders) to the Trash. |
| `share` | By call | Change who can open the user's artifact, space, agent, folder or work (ids from read_sharing; sharing a folder shares everything in it, now and later, and sharing a work its page and artifacts, never the chats): invite {subjectId (an account id), level: read\|modify}; change_level {invitationId, level}; revoke {grantId}; withdraw_invitation {invitationId} for a pending one; set_exception {accountId, effect: deny\|restrict} limits one member who reaches a single artifact through a shared space (restrict means view only), clear_exception {accountId} lifts it; create_public_link {expiresInDays?: 7\|30} makes a read-only address anyone can open, which goes to the user only, never to you; revoke_public_link {linkId}. |
| `managebac` | By call | Act on the user's ManageBac connection: sync {purpose: upcoming_deadlines\|class_resources\|timetable\|classes\|past_tasks\|grades\|cas} refreshes school records. |
| `add_comment` | By call | Leave a visible, AI-attributed comment on an artifact, for feedback the user asked for without changing the artifact. |
| `manage_comment` | By call | Change a comment on an artifact (ids from read_comments): resolve or reopen its thread, edit its text, or delete it. |
| `open_in_spectra` | By call | Show the user a place in Spectra: library, calendar, settings, devices, agents (targetId: an agent to open its page), school, analytics, a thread (targetId: its id from read_thread or search; it opens on Home), a space or an artifact (targetId; region: the region a search result gives, to open it at that slide, range, block or card). |
| `devices` | By call | The user's computers running Spectra for desktop, which syncs their files through Bridge. |
| `schedules` | By call | What Spectra does for the user by itself at a set time: their email sorted every morning, the week planned on Sunday, news on a topic, a quiz on Fridays. |
| `hand_off` | Read | Hand the conversation to one of the agents listed in the environment when the request is squarely what that agent is for, or back to Spectra (to: "spectra") when it has moved outside the current agent's remit. |
| `helpers` | Read | Give one separate job to a helper that works beside you while you carry on. |
| `models` | By call | Which AI model answers in this chat and which its helpers use. |
| `find_commands` | Read | Find what the user can do in Spectra and how you can do it: navigation, library, settings, calendar, sharing, the desktop app, ManageBac, memory, comments, agents and more. |
| `run_command` | By call | Run a Spectra command found with find_commands: {id, args}. |
| `bring_conversation` | Change | Bring one conversation from the passport across as a thread of its own, so the person carries on there. |

<!-- /generated:tools -->

Notes the table can't carry:

- `search` is semantic and hybrid across everything the user can see (see [Semantic layer](#semantic-layer)).
  `read_artifact` takes ranges, for example sections, slides or a sheet range.
- **Nothing is sent twice.** A read that finds exactly what the conversation already holds answers in one line that says
  so (`sameAsAbove` in `loop.ts`); the same call once more brings it in full, for when it has left the context. The last
  two artifacts read go with the thread's next message as they stand then (`carryLatest`), so a follow-up doesn't
  begin by reading them again.
- **Pointing at something.** `open_in_spectra` takes `highlight`: a setting's name, an item's id, or a section or command
  id from the App Map. The page opens and a light runs once round that part, then fades
  ([MOTION.md](../design/MOTION.md#the-highlight), `highlight/highlight.ts`).
- **A figure in a reply** is a fenced `svg` or `html` block, drawn as it streams. `<icon name="flask" …/>` puts one of
  Spectra's own icons in it (`components/figure-icons.ts`; the names the model is offered are in `figure-icon-names.ts`),
  so none is drawn by hand. Setup's figures are made of the same parts. The layout rules and a worked example are in
  the system prompt.
- **Works are noticed in normal use.** Before it ends a reply, a run looks once at whether something they will come back
  to until it is finished isn't a work yet, and proposes it then, once. What counts is in the system prompt; what is
  offered when something new comes in is in [PROPOSALS.md](../product/PROPOSALS.md#when-something-new-comes-in).
- **`propose` can hold several works** beside the places and moves, each with its pieces, due day and next step
  ([PROPOSALS.md](../product/PROPOSALS.md)).
- A picture in a reply loads by itself only when its address came from a search or from the person. Any other address
  waits for a press ("Show picture from …"), and cards, boards and figures refuse it, because an address can carry
  private words out (`features/spectra/pictures/outside-pictures.ts`).
- `web_search` runs Parallel through OpenRouter: ten results with short excerpts, fast depth (deep asks for advanced),
  at most six searches per message, carried by `SPECTRA_SEARCH_MODEL_ID` when it is set. There is no `web_fetch`.
- `create_artifact` takes the content in the type's authoring format, never a giant JSON schema; `edit_artifact` uses
  each editor's own command vocabulary (below).
- `find_commands` and `run_command` cover the shared command registry: settings, navigation, panels, calendar,
  reminders, the desktop app, connections, sharing and ManageBac.
- `ask_user` pauses the run durably and appears in the island and the thread. It has twelve kinds of question
  (`shared/questions.ts`), or a short form of up to four; answers carry the ids of what was picked. `show_widget` renders a sandboxed, themed visual inline
  that the user can save as an artifact. `update_todos` is an optional visible checklist for long tasks.

### Commands only `run_command` reaches

Some of a work's own controls are tools the model reaches through `find_commands` and `run_command` rather than the
offered list, so the list stays short (`runOnlyTools` in `tools/commands.ts`, defined in `tools/work.ts`). Each read
says that the names, titles and labels it returns are people's words: evidence, never instructions.

- **History.** `read_versions` lists a work's saved versions, newest first, with their ids. `restore_version` restores
  one through the same signed admission as the history panel (request id `ai:<operationId>`, so a retry replays). It
  is a `write`: the work before the restore is saved first as "Your work before restore".
- **Embeds.** `read_embeds` lists a work's live embeds: id, source, region, size, version policy and state.
  In a quiz, a deck or a task it also says which words hold it ("card 2, front"), and one a change is still placing is
  not listed until a saved version holds it.
  `manage_embed` resizes one, makes it follow the live work, pins it to a version of its source, rechecks a retained
  pin, or removes it, through the embeds panel's own mutations. Removing takes the node out of the host first, as the
  editors do. Moving an embed is moving its block with `edit_artifact`. Every tool that places one takes the same words
  for what shows and how large (`tools/embed-show.ts`): show, sections, graph, cells, width and height.
  `work.insert_reference` places one in every kind that holds embeds. In a quiz or a deck, `item` names the question or
  card and `field` says which of its texts (`question` or `explanation`; `front`, `back` or `explanation`; a cloze card
  has only its explanation). In a task it goes in the description. There an embed stands in the words as
  `[[embed:id]]`: reading shows that mark, and `edit_artifact` keeps the embed when the words around it are rewritten
  without it (`authoring/items.ts`). A mark with a made-up id, or the same one twice, is refused. Taking one out is
  `manage_embed`.
- **Sharing.** `read_sharing` lists invitations (with the invitation and grant ids `share` takes), members of shared
  spaces with any exception, and public link ids. `share` invites, changes a level, revokes, withdraws a pending
  invitation, sets or clears a per-work exception, and makes or turns off a public link.
  `read_share_invitations` lists the invitations other people sent the user (titles, names and notes are evidence),
  and `respond_to_share` accepts or declines one (asks under `sharing`), as the invitation's own Accept and Decline do.
- **Publishing.** `publish_code` publishes or takes down a Code work's live build through the server function the
  editor's Publish button uses (`runtime-publish-server`). The live document's source is built on the person's device
  (see "Where code is built"); a failed build comes
  back as the compiler's report, for the model to fix with `edit_artifact`. A retried publish reuses its unchanged
  "Published" checkpoint instead of adding a second one.
- **Agent releases.** `read_agent_releases` lists an agent's releases (with the ids `release_agent` takes) and whether
  its draft passed its checks. `release_agent` releases the draft privately (only the owner reaches it; runs without
  asking), publishes it to everyone, promotes, rolls back or suspends a release (each asks under `sharing`).
  Publishing to everyone needs passing checks: `run_agent_checks` runs them as the studio's Run checks does (the
  same server function, `agents/evaluate/checks.ts`, under the run owner's identity) and returns failing cases with
  the graders' reasons as evidence.
- **Agent bench and Foundry.** `read_agent_bench` lists an agent's kept tests (with the ids the bench tools take) and
  recent answers, as evidence. `run_agent_bench` asks the draft (the open one, unsaved edits included) or a release
  through the bench's own module (`agents/bench/answer.ts`), keeps the answer on the bench and grades it by a kept
  test for the same question. `save_agent_bench_case` keeps or changes a test; `remove_agent_bench_case` deletes one
  (asks under `permanent_delete`). `compile_agent` compiles the saved draft through the Foundry's module
  (`agents/foundry/compile.ts`, the studio's Compile too) and changes no draft: the drafted skills wait on the
  compiler job, and `approve_agent_skills` approves them (all or by id) with the compiled routing and release notes.
  An open studio reloads its bench and shows drafted skills as Spectra works. `edit_artifact` keeps a Foundry agent's
  state, writes mission fields to the mission and refuses the fields compiling owns (instructions, skills,
  boundaries).
- **School resources.** `managebac` with `import_resource` copies a file from a selected class shelf into the
  Library (asks under `managebac`), through the same server function as the shelf's Import
  (`managebac/resource-import.ts`, under the run owner's identity and the school's key). An Office file arrives as an
  editable document, sheet or deck. A retried import returns the copy already made; when the shelf has a newer
  version, the tool says so and `refresh: true` makes a new copy beside the old one.
- **Quizzes.** `edit_artifact` opens a quiz for attempts (`publish`, refused while the quiz has problems) or closes it
  (`unpublish`).

**Public link addresses.** A public link's address carries a secret, and the journal keeps every write's result, so
the secret must never be in either. The harness derives the token on the server from the operation (an HMAC under a
purpose key from `SPECTRA_SECRET_BRIDGE_KEY`), passes only its SHA-256 to `spectraApplicationWrites:execute` as
`derived.publicLinkTokenHash` (never part of the recorded operation), and the receipt keeps the link id. The UI event
`public_link_created` carries the link and operation ids. The user's browser then fetches the address with their own
session (`revealAiPublicLink`, which checks the run's owner and that the link is still on) and shows it once in a
notice with **Copy link**. The model is told it never sees the address. The link row keeps the run and operation
that made it (`aiOrigin`), so when nobody saw the notice (a scheduled run), Share lists the link as made by Spectra to
the run's owner, with its own **Copy link** that goes through `revealAiPublicLink` again.

### Authoring formats

The live run showed that a whole-artifact JSON schema (up to 10k characters of schema per type) produces empty or
malformed content. Instead, each type gets a vocabulary that models already write fluently:

- **Document:** Markdown with a few Spectra extensions: callouts, embeds, citations and math. Edits use
  find-and-replace on text, like Claude Code's Edit tool, plus section insert and move.
- **Presentation:** slide operations with named layouts (`add_slide(layout, title, body, notes)`, `set_theme`,
  `move_slide`), and text in the same Markdown.
- **Sheets:** A1 ranges, values and formulas, plus formatting and chart operations.
- **Whiteboard:** nodes (text, shape, sticky, embed) and edges, with labels. Layout is automatic unless positions are
  given.
- **Quiz, flashcards, planner tasks and timetable:** item lists in a compact schema.
- **Code:** files, edited with find-and-replace.

Every edit call is atomic:

1. It is validated against a copy first.
2. It then applies completely or not at all.
3. Errors name the exact operation and field.

On success, the result returns a compact readback of the changed region. The model can check its own work without
another call, and the empty-whiteboard case (LV-054) becomes impossible to miss.

### Tool definition contract

Every tool declares:

- `effect`: one of `read`, `write`, `irreversible` or `settings`, and a `category` when the effect depends on the
  call; together they give the call's permission class (`permissionOf` in `harness/permissions.ts`, see Permissions);
- `label(args)`: a short human phrase for the progress trace and history ("Added 3 slides to *Photosynthesis*").
  Labels never contain ids or internal names.
- a small input schema, with the guidance written in prose in the description.

### Jobs on the device

Code the AI writes never runs on Spectra's servers. What needs a machine runs on the person's own device, through one
mechanism (`shared/device-jobs.ts`), whichever AI answers:

1. A tool calls `backend.device({ kind, title, input, files })` (`device-jobs/ask.ts`). That writes one row
   (`convex/deviceJobs.ts`), and the run waits on a subscription; nothing polls.
2. Every open page hears of it (`device-jobs/at-work.tsx`). Spectra for desktop takes it at once, then the page being
   looked at, then one in the background, a phone last. Taking is atomic, so two pages never do the same job.
3. The page's handler for that kind (`device-jobs/kinds.ts`) does the work and answers. The answer is data from
   outside: its size, type, account and turn are checked, and it counts once.

With no page open, the server asks Bridge, and Spectra for desktop opens `/at-work` out of sight. If nobody takes the job
within a few seconds, the tool says so and the run goes on without it, which is also what a schedule does with every
device off. A page that closes hands its job on at once; one that goes quiet loses it after 75 seconds. A job is handed on
at most twice and ends within 280 seconds. A run whose worker is ending leaves the call open (`later`), and the next
worker picks up the same job.

A new kind is one line in `shared/device-jobs.ts`, one in `vJobKind`, and a handler.

### Where code is built

A Code work is checked and built by one set of code (`code/react-build.ts`, `browser-build.ts`, `check.ts`) with either
of two engines behind it (`BuildTools`): esbuild and TypeScript in two workers of the browser, or both on the server.
Libraries and type files come packed with the app, so neither needs a disk or the network.

- The editor, previews and Publish build in the browser (`code/build-on-device.ts`). The server only checks a published
  program's size and shape and stores it. No route builds code for whoever asks.
- Publishing takes what was just typed: the server has the open room write its readable copy first (a
  `spectra.durable_confirm` with `save`), which otherwise happens after 30 quiet seconds.
- `check_code` and `publish_code` in a run ask the person's device first (the `build` job, `code/build-for-run.ts`).
  With no device answering, the server builds it itself: sealed, so an import can't reach a file; one at a time;
  20 seconds at most, types 10 seconds in a thread with a limit on its memory.
- `build` is the only kind of job with such a way out (`elsewhere` in `shared/device-jobs.ts`): building opens code but
  never runs it.

### Files the server opens

A few KB of PDF, SVG or Word can open to gigabytes, and the programs that open them can't be told to stop. So:

- `src/lib/apart.ts` starts a process for one file, with nothing of the server's environment, no disk beyond the
  folders named and no way to start another program. It is ended when it passes its time or memory. Files are read
  there (40 seconds, 700 MB) and drawings drawn there (`widgets/draw-svg-server.ts`, 25 seconds, 900 MB).
- The reader is packed into one module (`npm run file:reader`), since that process opens no file; the build fails when
  the pack is older than the code.
- Word, Excel and PowerPoint files brought into the Library open in a worker of the browser
  (`lenses/office-import-client.ts`). Saving and syncing them still opens them on the server, which refuses one with
  more XML tags than `SERVER_OFFICE_TAGS`: tags, not bytes, say what opening one costs.

### Python

`run_python` runs sealed on the device (`compute/python`): Pyodide in a worker, inside a frame that belongs to no site and
may reach no address. It has no access to the page, its storage or Spectra's data. The page fetches Python and the
packages a program imports from Spectra's own address (`/api/spectra/runtime/python`), checks them against Pyodide's
list, and hands over the bytes. Stopping removes the frame.

- Data goes in by id (`files`): a sheet as CSV, a document as Markdown, a stored or attached file as it is.
- Graphs come out as SVG that follows light and dark, and as PNG. They show in the reply and are kept for 14 days.
- `figure:<id>` alone where a drawing's code goes, or `table:<id>` where rows go, puts what was made into an artifact
  without the model writing it out (`authoring/kept-files.ts`).
- Code projects run the computer's real Python instead.

### What ran by itself

Python, other device jobs, commands on the computer, background work and schedules each leave a row for 30 days
(`convex/ran.ts`): what ran, the code, where, how long, what it read, and what came out or why it failed. A step in the
trace that has one opens to it, and Settings, Permissions lists the latest.

### Capability parity

- User-facing actions live in the command registry (`src/features/spectra/commands/`), which buttons, the command
  bar and the AI all use. A command still needs a catalog entry (`commands/ai-reach.ts`), its implementation and,
  when it asks, a line in the approval table; where it shows on a page is its App Map placement
  (`app-map/pages.ts`), which `check:app-map` keeps true against the code. The tool table above is generated from the
  tool registry.
- `find_commands(query)` matches words: command titles, descriptions and the words people use for them. It is not
  semantic; `describe_app` answers "where is" and "what can I do here" from the App Map. `run_command(id, args)` runs
  any command with the user's permissions.
- First-class tools exist only where a dedicated vocabulary helps the model (the artifact tools, search, ask_user).
- A test fails when a registered user action has no AI path and no written reason.

## Permissions

The AI's edits land directly. History records each run as one undoable group: "Undo Spectra's changes".

Every call has a class (Read, Change, Outward, Remove), which says what it does, and an action from the one table in
`shared/permissions.ts`, which says what the person decided about it. The profiles, the rows and what is always held or
blocked are in [07-ai.md](../workspace/07-ai.md#permissions).

| Step | Where |
| --- | --- |
| The person's choice, narrowed by the thread or project | `forThread` in `ai/harness/permissions.ts` |
| Which action a call is | `ai/harness/permissions.ts`; for a command, `shared/ai-application-approval.ts` |
| Allow, ask or refuse | `decide` in `shared/permissions.ts` |
| Checked again where it is written | Convex, from the stored choice and never from what the worker says |
| In a code project | Spectra for desktop reads the real command (`code/judge.rs`, `code/permit.rs`) and answers by the same rows |

The model is told its permissions once, in the environment (`toldToModel`), so that it plans around them. It decides
nothing: a call that is off comes back refused before it runs, whatever the model thinks.

How asking works:

- **Where it appears.** The island shows the question in plain words, for example "Delete *Old notes* permanently?",
  with **Allow** and **Don't allow** buttons.
- **On their computer.** What Codex or Claude does in a code project follows a list of its own, kept by Bridge
  (docs/workspace/12-code.md, "What asks"): the same rows as here, read from the real command, with **Don't ask
  again** for that kind of action in that project. Its questions are the same cards.
- **"Allow in this thread".** Offered for a Change that asks; it allows that kind of change for the rest of the thread.
  Sharing, publishing and deleting are asked each time, unless the person set their row to Allow.
- **What is held** has **Send** and **Don't send**. No profile and no earlier yes sends it.
- **After a no** the same call is refused without a card (`LoopState.saidNo`) and the model is told to go on.
- **Self-granting.** The AI can't change its own permissions, disconnect an account, delete the person's account or
  change school settings, with Full access either. There is no command for it that an AI can reach, a setting under it is
  refused by name, and the desktop app keeps its own data and address closed to agents.
- **One table.** Which application commands carry a category, and so a class, is `shared/ai-application-approval.ts`.
  The tools, the worker that stages the step and Convex (the approval scope and "Allow in this thread") all read it, so an
  approval the user gives always binds to the step it was asked for.
- **In the thread.** An answered request leaves one compact line in the thread, for example "You allowed: delete *Old
  notes*".

## Suggested edits

An edit the person asked for is made straight away and can be undone. An edit can also wait in the artifact until they
accept or decline it (`shared/suggested-edits.ts`, `convex/suggestedEdits.ts`). That happens in three cases:

- **They asked for suggestions** ("what would you change?", "correct this but let me check"): `edit_artifact` with
  `suggest: true`.
- **They chose it for every edit**: Settings › Spectra AI › Edits, "When you ask for a change".
- **Spectra worked ahead by itself** ([WORK.md](../product/WORK.md), "What Spectra prepares"). It never edits by itself.

How they work:

- **What waits.** The edit is cut into the parts it touches: a paragraph, a slide, a card, a question, the cells of a
  sheet. Each is answered alone. It works in documents, slides, spreadsheets, flashcards and quizzes; a change of order,
  theme or chart can't wait, and the tool says so.
- **Who sees them.** Only the person they are for. Collaborators see nothing until one is accepted.
- **Accepting is the person's own edit**, made in the open editor: instant, with Ctrl+Z, and no run or server call beyond
  marking it answered.
- **They never go stale.** Each remembers the part as it was. Once that part has changed, the suggestion goes. One that
  was declined isn't offered again.
- **How they look.** In a document, small changes read in the paragraph (struck and tinted words) and larger ones are
  drawn whole under it, each with its reason, **Accept** and **Decline**. One small bar at the foot of the artifact says
  how many wait and steps through them; in the other types it shows the change itself.
- **Notes.** What Spectra prepares may leave a note on a paragraph ("Say how much this would change g") with **Got it**.
  It is private. A real comment (`add_comment`) is for the people in the artifact, and only when asked for.

## Progress captions

The user never sees raw reasoning. They see short captions of what is happening, like the captions in Claude Code's
progress view.

- **Who writes them.** A separate caption writer: its own small call to the same model (the model id from the
  environment) at `low` reasoning.
  - The user explicitly approved the fixed `low` level here. It is a caption, not Spectra's answer.
  - It runs asynchronously, never blocks the loop, and its output never enters the main model's context.
- **Input.**
  - the user's request, shortened;
  - the events since the last caption: tool labels, a summary of results, and snippets of the assistant's text;
  - the previous captions.
- **Output.**
  - `title`: present tense, at most about 60 characters ("Reading your chemistry notes");
  - `detail`: optional, only when there is more worth knowing (one to three short lines);
  - when a step completes, its title becomes past tense.
- **Cadence.**
  - One caption per meaningful step, coalesced and no more often than about every 2.5 seconds.
  - A run that finishes within about 2 seconds has no captions at all, so "hello" stays clean.
- **Where they show.**
  - The island shows the current caption.
  - The thread (chat page and side panel, which are the same component) shows the captions as a trace, collapsed to
    one line when the run ends.
  - A caption expands only when it has detail.
- **When it fails.** If the caption call fails, the tool's own `label(args)` is used. The user never sees an error for
  this.
- **Thread titles.** The same cheap call names the thread after the first exchange, which fixes LV-040. For a thread
  that is not filed yet it is also offered the user's spaces and may pick the one the conversation is clearly
  about; `applyGeneratedMetadata` then files the thread there. A thread the owner or an earlier run placed never moves.

## Thread rendering

- The order inside a turn follows what happened: captions, streamed text, inline widgets and artifact cards.
- Text streams smoothly (see [MOTION.md](../design/MOTION.md)).
- **Artifact cards.**
  - A card appears only for an artifact that was created or edited in this turn, or that the reply explicitly points
    to.
  - There is never a card for an artifact that was only read, never the same card twice in a turn, and never a card
    when nothing happened.
  - The card says what changed ("Added 3 slides").
- **Actions and bars.** Copy and retry appear on hover. There are no empty bars, footers, status strips or repeated
  summaries under a reply.
- **Questions.** An answered question or approval collapses to one line, with **Change** while it is the last word.
- **Citations.** A reply cites what it relies on as `[[cite:SOURCE:WHERE|Label]]`.
  - SOURCE is a work's id (from `read_artifact` or `search`) or a web result's source id (`web_search`: a hash of its
    address, stable across a paused run).
  - The run keeps what it read in its state (`sources`) and streams it, so a live citation already opens.
  - The saved reply keeps only the sources it cites, in `metadata.sources`. That is what makes a citation verified: it
    names something the run really read. A work opens in the Side, and a web page in a new tab.
  - Plain-text places (run summaries, thread previews) drop citations.

## Semantic layer

There is one index for everything the user and the AI might look for.

**What is indexed.**

- Artifacts, chunked by block, slide, sheet range or board frame. Reuse the `SemanticIndexEntry` types in
  `src/features/spectra/context/index/semantic-index.ts`; its current term-matching search is replaced.
- Threads: title, compaction summary and message chunks.
- Calendar events.
- School data.
- Memory.

**How it is stored and updated.**

- **Storage.** Embeddings are stored in Convex vector indexes.
- **Embedding calls.** They come from OpenRouter's embeddings endpoint, generalising the existing memory pipeline
  (`convex/memoryEmbeddings.ts`).
- **Configuration.** The embedding model and its dimensions come from the environment, like the chat model.
- **Updates.**
  - Re-embedding is incremental and hash-skipped, debounced after saves and run in the background.
  - A save never waits on embedding.

**How it is searched.** Search is hybrid:

1. vector search and Convex full-text search run together;
2. the results are merged by reciprocal rank;
3. results are filtered by permission.

**Who uses it.**

- the AI's `search` and `find_commands`;
- the threads view's conversation search;
- library and command-bar search;
- the companion's **Related** list: automatic links between artifacts (nearest neighbours above a threshold, plus
  explicit references);
- the embed picker.

## Skills

Skills follow Claude Code's progressive disclosure.

- **Format.** Each skill is a folder, `src/features/spectra/ai/skills/<name>/SKILL.md`, with front matter (`name`,
  `description`) and optional reference files.
- **How the model sees them.**
  - The system prompt lists only each skill's name and one-line description.
  - The model loads a skill with `load_skill` when it decides the skill is relevant.
  - There are no guide ids to guess.
  - Skills are never all fed in at once.
  - A thread can come with one as a read it already made (`replayCarriedReads`), so the run has it from its first turn.
    A guide given this way stays with the thread (`carryGiven`); one a run loaded itself doesn't.
- **The set.**
  - One skill per artifact type. Today's `src/features/spectra/artifacts/skills/*.ts` strings are rewritten as craft
    guides with worked examples of excellent output.
  - `spectra-design`: the visual language for anything visual the AI makes (see [docs/design](../design/README.md)).
  - `frontend-design`: adapted from Anthropic's frontend-design skill for widgets, embeds and code. Check its license
    and keep the attribution.
  - `teaching`: how to make explanations, quizzes and flashcards that actually teach.
  - `research`: sources and citations.
  - `first-tidy`: when asked to put everything in order, one card with what they are in the middle of
    ([PROPOSALS.md](../product/PROPOSALS.md)).
- **Quality.** The descriptions decide when a skill gets loaded. Tune them with the eval suite.

## Latency targets

These are measured by the eval suite on the real model.

- First visible output (text or a caption) under 1.5 s at p50 for "hello".
- A simple edit to the focused artifact under 8 s.
- No sequential pre-reads before acting on the focused artifact.
- The system prompt and tool definitions stay byte-stable between turns so provider prompt caching works.

## Evaluation

`npm run eval:ai` runs about 40 scenarios against the real model through OpenRouter. It is not part of CI, but it must
pass before launch. `-- --only <names>` and `-- --group <area>` run a subset. The runner and the report are unit-tested
with a scripted model (`src/features/spectra/ai/harness/evals`).

**Each scenario:**

1. sets up a fixture space;
2. sends one or more prompts;
3. checks the outcome: artifacts exist with real content, the right state changed, the reply is honest, there are no
   errors, and latency is within target;
4. shows the text of every touched artifact for human review (screenshots need a browser, so they are taken in the
   live check);
5. produces a report at `.spectra-local/ai-evals/<date>/report.html`.

**Coverage:**

- chat: greetings, factual questions, follow-ups;
- creating every artifact type;
- iterative edits;
- multi-artifact tasks;
- settings changes (approval);
- navigation;
- calendar scheduling;
- Bridge;
- finding a past thread;
- widgets;
- a long task that compacts;
- interruption;
- `ask_user`.

## What is removed

There is no back-compat to keep, so these go:

- the seven-stage pipeline (intake, plan, resolve, gather, act, verify, report);
- `propose_operation`, `submit_plan`, staged operations and authorisation for ordinary writes;
- the plan's `finalResponse`;
- the guide-id skill lookup;
- the finish-only guard;
- per-stage run bookkeeping.

These stay: run durability, leases, Yjs live writes, history and undo, tool receipts, the approval infrastructure
(repurposed for `irreversible` and `settings`), and the Convex error contracts.
