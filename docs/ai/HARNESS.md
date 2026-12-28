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
   - A run fails only when the model provider (OpenRouter) cannot be reached after retries. Every other path ends in a
     reply.
4. **Never constrain the model.**
   - Model, provider and reasoning come only from the environment (`src/features/spectra/ai/model-config.ts`).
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
- **The order** (`ai.runtimeThen`, Settings → AI, "If it can't answer"; default Spectra) says what follows when the
  person's runtime can't answer. Each runtime gets one quiet retry: after a second when it couldn't be reached, at once
  on a fresh session when it went silent. A refusal (usage limit, signed out) is not retried. Then the next in the order;
  when the order runs out the run stops with one sentence. Spectra's model runs only when it is in the order
  (`withRuntimeChain`, `subscription-runtime.ts`). A move keeps the transcript, so only the unfinished turn is redone.
- Work that runs on a schedule always uses Spectra's model.
- **Thinking** defaults to Medium; side calls (titles, compaction, captions) run at the lowest level.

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

Compaction works like Claude Code's:

- When the context passes about 80% of the model's window, the same model (same environment config) writes a
  structured summary of the thread so far:
  - what the user wants;
  - decisions made;
  - artifacts touched, with ids;
  - what is still open.
- The summary replaces older turns; recent turns stay verbatim. In a long run on one request, the request stays word
  for word and the older part of the work after it is summarised too.
- However large the window, a transcript is summarised by about 260,000 tokens: past 272,000 OpenAI charges double,
  and every later turn sends it all again.
- A summary that fails is not asked for again before the transcript has grown by a tenth.
- The thread shows a quiet divider, "Earlier messages summarised", that expands to the summary.
- Nothing is silently truncated.
- Between runs, an ordinary thread past 40 messages keeps the last 16 word for word and folds the rest into the summary.

### A work's chat

A work has one chat for as long as it lasts ([WORK.md](../product/WORK.md#one-chat)), so it can't carry everything
said in it. It folds sooner, past 18 messages or about 40,000 characters, and keeps the last 8. A run in it starts
from:

1. the work's record, read fresh from the work (goal, decisions, next step, due day, artifacts with ids);
2. its notes: under 500 words on what still matters and isn't in the record or an artifact;
3. the last messages, word for word;
4. the names of its earlier chats and of its helpers.

Older messages are looked up with `search` and `read_thread`. The chat is told to keep the record current with
`works`, since that is what the next run starts from.

### Helpers

A work's chat can give a separate job to a helper: a run of its own, in a thread of its own, with the job, the record
and the artifacts it may change. It never sees the chat. `convex/workChats.ts` checks every limit, whatever the model
was told:

- two at work at once, eight names in one work;
- no helper has helpers;
- an artifact given to one helper is left alone by the chat and by the other until it is back;
- a helper can't ask the person anything: it says in its report what it couldn't settle.

A name already known is the same helper again, with what it learned; jobs that have nothing to do with each other go to
two. Its report is always kept in the chat as a folded message, and reaches an answer that is being written in the
middle of it; with `then`, a chat at rest goes on from it by itself. `workChats.helping` gives the chat each helper's
latest step or thinking heading. Helper threads
are left out of thread lists, thread search and the island.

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
  with a marker per class that knows the course's command terms.
- **Chosen by the user.** The island's agent switch (see [ISLAND.md](../design/ISLAND.md#the-agent-switch)) sends an
  explicit agent id with the message. The run loads that agent from the start and does not route elsewhere. The choice
  stays with the thread until the user switches back to Auto.

### Attachments

Files attached to a message are uploaded first, then passed to the run as references. A message sent while a run is
waiting or working, attachments included, joins that run instead of starting a new one.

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
where the backend offers it (`view_board`, `read_attachment`, `run_python`, `hand_off`; `bring_conversation` only on a
passport thread). The class is the permission class (see [Permissions](#permissions)); "By call" tools take theirs
from what each call does.

<!-- generated:tools (npm run docs:harness-tools) -->

| Tool | Class | Does |
| --- | --- | --- |
| `create_artifact` | Change | Create a new artifact in the user's library. |
| `edit_artifact` | Change | Change an existing artifact with a list of operations, applied in order. |
| `read_artifact` | Read | Read an artifact in its authoring format: a document as Markdown, slides as an outline, a workbook as a grid with formulas, a board as nodes and edges, cards and questions as numbered lists, code with line numbers. |
| `view_board` | Read | Look at a whiteboard as a picture: a page as the board shows it, handwriting, ink marks, highlights, arrows, shapes, notes and printouts included. |
| `list_library` | Read | List the user's artifacts and files, newest first: titles, types, ids and where each lives. |
| `search` | Read | Search indexed content by meaning and words: artifact (down to a slide, section, sheet range or card), conversations, calendar items, school records and memory. |
| `read_thread` | Read | Read earlier messages of this conversation (or another, by threadId) when the context above leaves them out: messageId reads one whole message (from a search result), before or after (a message id) read the messages older or newer than it, and query finds the passage that best matches, by meaning and words. |
| `read_attachment` | Read | Open a file the user attached earlier in this conversation (an image, PDF or document), by its file id or name. |
| `read_comments` | Read | Read the comment threads on an artifact: each comment's id, author, where it is anchored, whether it is resolved, and its replies. |
| `web_search` | Read | Search the web for current or specialist information. |
| `run_python` | Read | Run Python 3 to calculate, analyse data or draw a graph, then use what it prints. |
| `read_calendar` | Read | Read the user's calendar between two dates: school deadlines, classes, personal events and scheduled work blocks, with their ids. |
| `read_school_data` | Read | Read the user's school records synced from ManageBac: upcoming deadlines, class resources, the timetable, classes, past tasks (the archive, by class and term), grades with feedback, or CAS (experiences, learning outcomes, reflections). |
| `read_syllabus` | Read | Read an IB course: Spectra's compact summary and the official IB guide's own text (syllabus with every sub-topic, papers, internal assessment, marking criteria and command terms). |
| `load_skill` | Read | Load a skill: the craft guide for a kind of artifact, with the authoring format for artifact types. |
| `describe_app` | Read | Describe a part of Spectra from its App Map: a page id from the index (such as library or settings), a section as page#section, an object type (such as artifact or event) or an action's command id. |
| `read_memory` | Read | Open one of your longer notes about the user, by the topic slug listed in the environment. |
| `update_memory` | Change | Change your notes about the user. |
| `bring_conversation` | Change | Bring one conversation from the passport across as a thread of its own, so the person carries on there. |
| `ask_user` | Read | Ask a question the user explicitly requests, or one needed to proceed (which of two similar items, a missing choice that changes the result). |
| `update_todos` | Read | Keep a short visible to-do list for work with three or more steps. |
| `show_widget` | Read | Show an interactive HTML or SVG visual inline in the conversation: a slider demo, a small simulation, a calculator, a chart, a labelled diagram. |
| `change_settings` | By call | Change the user's Spectra settings. |
| `calendar` | By call | Change the user's calendar. |
| `mail` | By call | Write an email for the user. |
| `organize_library` | By call | Organize the library: create_folder {name, destinationId?}, create_space {name, destinationId?}, rename {targetIds: [one id], name} (folders, artifacts and spaces), move {targetIds, destinationId}, link {targetIds, destinationId} (adds a shortcut without moving), pin and unpin {targetIds: [one id]}. |
| `tray` | By call | The tray: what the user is gathering before deciding what to do with it. |
| `works` | By call | Works: what the user is trying to finish (an essay, a test to be ready for, a project), each with its goal, next step, due day and the artifacts it needs. |
| `propose` | By call | Draw something you would make or tidy, on your own initiative, before it exists: it shows under your reply and waits on Home and in their Library, with Accept and Decline, and nothing changes until they accept. |
| `restore_from_trash` | By call | Bring library items back from the Trash to where they were, with any desktop files they had. |
| `save_version` | By call | Save a named version of an artifact: a checkpoint the user can return to from its history. |
| `show_work` | By call | Place an artifact live in your reply, where the user can use it without leaving the conversation: flashcards they turn, a quiz they answer, slides they step through, a sheet or document they read. |
| `manage_conversation` | By call | Rename, pin, unpin, archive or restore a conversation in the user's chat list, or file it in one of the user's spaces. |
| `move_to_trash` | By call | Move library items (artifact, folders) to the Trash. |
| `share` | By call | Change who can open the user's artifact (ids from read_sharing): invite {subjectId (an account id), level: read\|modify}; change_level {invitationId, level}; revoke {grantId}; withdraw_invitation {invitationId} for a pending one; set_exception {accountId, effect: deny\|restrict} limits one member who reaches a single artifact through a shared space (restrict means view only), clear_exception {accountId} lifts it; create_public_link {expiresInDays?: 7\|30} makes a read-only address anyone can open, which goes to the user only, never to you; revoke_public_link {linkId}. |
| `managebac` | By call | Act on the user's ManageBac connection: sync {purpose: upcoming_deadlines\|class_resources\|timetable\|classes\|past_tasks\|grades\|cas} refreshes school records. |
| `add_comment` | By call | Leave a visible, AI-attributed comment on an artifact, for feedback the user asked for without changing the artifact. |
| `manage_comment` | By call | Change a comment on an artifact (ids from read_comments): resolve or reopen its thread, edit its text, or delete it. |
| `open_in_spectra` | By call | Show the user a place in Spectra: library, calendar, settings, devices, agents (targetId: an agent to open its page), school, analytics, a thread (targetId: its id from read_thread or search; it opens on Home), a space or an artifact (targetId; region: the region a search result gives, to open it at that slide, range, block or card). |
| `devices` | By call | The user's computers running Spectra for desktop, which syncs their files through Bridge. |
| `hand_off` | Read | Hand the conversation to one of the agents listed in the environment when the request is squarely what that agent is for, or back to Spectra (to: "spectra") when it has moved outside the current agent's remit. |
| `find_commands` | Read | Find what the user can do in Spectra and how you can do it: navigation, library, settings, calendar, sharing, the desktop app, ManageBac, memory, comments, agents and more. |
| `run_command` | By call | Run a Spectra command found with find_commands: {id, args}. |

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
  `manage_embed` resizes one, makes it follow the live work, pins it to a version of its source, rechecks a retained
  pin, or removes it, through the embeds panel's own mutations. Removing takes the node out of the host first, as the
  editors do. Moving an embed is moving its block with `edit_artifact`.
- **Sharing.** `read_sharing` lists invitations (with the invitation and grant ids `share` takes), members of shared
  spaces with any exception, and public link ids. `share` invites, changes a level, revokes, withdraws a pending
  invitation, sets or clears a per-work exception, and makes or turns off a public link.
  `read_share_invitations` lists the invitations other people sent the user (titles, names and notes are evidence),
  and `respond_to_share` accepts or declines one (asks under `sharing`), as the invitation's own Accept and Decline do.
- **Publishing.** `publish_code` publishes or takes down a Code work's live build through the server function the
  editor's Publish button uses (`runtime-publish-server`). It builds the live document's source; a failed build comes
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

Every call has one permission class (docs/workspace/07-ai.md, "Permissions"), in an area: Library, Calendar,
Connections, or files on the person's computers.

| Class | Examples | Default | The person can |
| --- | --- | --- | --- |
| **Read** | search, read artifacts, calendars and tasks | Runs | Turn off per area |
| **Change** | create, edit, move, rename, archive, move to Trash, schedule, set a reminder, a setting | Runs, and can be undone | Set an area to "Ask before changes" |
| **Outward** | share, invite, a public link, a published Code build, writing to ManageBac | Always an approval card naming who receives what | Nothing: always asked |
| **Remove** | permanent deletion, emptying the Trash, stop syncing, overwriting a file on the person's computer | Always an approval card | Nothing: always asked |

Sharing is Outward, not a setting: it can't be undone once someone has seen what was shared.

How asking works:

- **Where it appears.** The island shows the question in plain words, for example "Delete *Old notes* permanently?",
  with **Allow** and **Don't allow** buttons.
- **"Always allow".** Offered only for a Change in an area set to "Ask before changes"; it allows that kind of change
  for the rest of the thread. Outward and Remove are asked every time.
- **Settings.** Settings › Spectra AI › Permissions has one row per area, "Read and change" or "Ask before changes",
  and Read can be turned off. There is no switch that turns asking off for Outward or Remove.
- **Self-granting.** The AI can never change its own permission settings, disconnect an account, delete the person's
  account or change school settings. Those are always the person's.
- **One table.** Which application commands carry a category, and so a class, is `shared/ai-application-approval.ts`.
  The tools, the worker that stages the step and Convex (the approval scope and "Always allow") all read it, so an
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
