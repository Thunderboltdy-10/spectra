# Continuing work in Spectra

**Product and implementation proposal · 21 December 2026, extended 22 December**

Built, with [what was added after the first test](#added-after-the-first-test). Where the two disagree, the
addition wins. How it behaves inside ChatGPT and Claude is in [MCP.md](../MCP.md#what-the-full-build-adds).

A student says “Let's finish my Econ IA.” They expect to see the right draft, remember why they chose
that argument and know what still needs doing. They shouldn't have to remember which assistant helped,
what the conversation was called or where they filed the article.

**Give each outcome a working record that agents can revise across conversations.** The title and
one-line message are what the student normally sees. The detailed context is for resuming the work and
can be inspected and corrected on request. Begin with a message, an assignment or a blank document in
Spectra, ChatGPT or Claude. Never require a project setup step.

| Decision | Where to start |
|---|---|
| Where a work is talked about | [One chat](#one-chat) |
| What agents read and edit | [Shared working record](#the-record-agents-maintain) and [when it changes](#update-timing-by-client) |
| What the student sees | [A week with one piece of work](#a-week-with-one-piece-of-work) and [Home and Library](#home-and-library) |
| How one file serves several goals | [Organization within a unit](#organization-within-a-unit) |
| What happens on a click | [Continue](#what-continue-does) |
| How the assistant identifies the right goal | [Recognition](#recognizing-the-work) |
| What persists and what can travel | [State](#what-to-keep) and [updates](#keeping-progress-accurate) |
| What happens when an agent misses an update | [Spectra inference](#when-spectra-uses-openrouter) |
| How work can grow or involve others | [Moving, growing and sharing work](#moving-growing-and-sharing-work) |
| How the day changes | [Morning brief](#one-morning-brief) |
| What an agent should build first | [Delivery and tests](#delivery-and-tests) and [MCP guide](../MCP.md) |

## One chat

Agreed on 28 December 2026. Where an older paragraph disagrees, this section wins.

**A work has one chat, and it lasts as long as the work.** Wherever the work is pressed (the sidebar, the island, the
Library, Home, its page), what is written goes there. Nobody picks a thread, names one or starts a new one to keep
Spectra quick.

- **It keeps itself short.** A run in it starts from the work's record (goal, decisions, next step, artifacts), short
  notes on what was said before, and the last few messages. Anything older is looked up when it is needed
  ([HARNESS.md](../ai/HARNESS.md#a-main-chat)). Nothing is deleted: the person can scroll up to all of it.
- **How a work gets it.** The thread a work is started from becomes its chat. A work made another way gets one the
  first time it is opened. A thread about a work can move into it, by the person or by Spectra; it says "This chat is
  now in Economics IA", with Undo.
- **Earlier chats.** Other threads about the work, and a chat the person started afresh from, stay with it, folded
  away. Any of them can be gone on in, which makes it the work's chat again.
- **Other subjects.** A quick question is answered where it is asked. Real work on another work is offered to that
  work's chat ("Continue in Biology") and never moved in the middle of an answer.
- **Outside a work** a thread is an ordinary thread.

**On its page.** Under the suggestions stands **Continue the chat**, a full-width button with the last thing said, unless
the chat is open beside the page already. Below it are who is helping now, then what helpers did and the earlier
conversations, newest first: three are read, the rest fade out of focus until **Show all** is pressed
(`work-units/work-chat.tsx`).

**A suggestion is sent, not left in the field.** Every suggestion Spectra acts on is said in the work's own chat with one
press, never in a new thread: **Ask**, and **Do this**, which also makes it the work's next step. **Continue** and **Open**
show the artifact to go on in and ask nothing. If it can't be sent, the words wait in the field to be sent again.

**Helpers.** The chat does the work itself. For a separate job, such as checking every source while it goes on
writing, it can ask helpers: three work at once and one more waits its turn, none has helpers of its own, and never two
on one artifact. A helper that lacks something asks the chat, which answers it or asks the person, and then goes on. A
helper is known by its name and can be asked again. While one is at it, it stands at the foot of the chat, always in
sight, with what it is on this moment, or what it waits for, under its name; what it brought back is folded under one
line. The work's page has it too, with Stop. The island never shows them
([HARNESS.md](../ai/HARNESS.md#helpers)).

**Finished or removed.** A finished work leaves the sidebar; a removed one goes to the Trash. Its main
chat is never deleted: a finished work keeps it, and a removed one's becomes an ordinary thread once the work is gone.
Its earlier chats and its helpers' are deleted 30 days later, and until then taking the work up again or restoring it
brings everything back. Its artifacts stay where they are in the Library. A code project can be one of them: it opens
from the work, and one made in the work's chat is in it by itself ([12-code.md](../workspace/12-code.md)).

**On the Passport.** Works have a leaf of their own beside the notes: the ones going on, each with the day it was started, then the finished ones by month, each with the days it was started
and finished, two or three sentences on what it was and what came of it, and what is in it to open. Those sentences are written once, soon after it is finished (`finishedWorks`,
`convex/finishedWorks.ts`) and are remembered like a note Spectra can read but not change. Taking the work up again and finishing it again writes them
anew. Works finished before this are written up a few at a time when the leaf is open.

**When it is due** is a day and, when there is one, a time. A day changed alone keeps its time.

**A work and a space.** A **space** is where things belong: a class, a project, an area of life. It has no end. A
**work** is something to finish, with its chat. Together they are the person's workspace, which is the word for all of
Spectra and for nothing smaller. Only what people and the AI read says "space": the code and the stored data say `workspace` for it
everywhere.

## Added after the first test

Agreed on 22 December 2026. Where an older paragraph disagrees, this section wins.

- **Real Home and Library.** Work lives in both, in Spectra and in the hosts.
- **A card you can use.** The work card is made like the Library's shelf: custom, interactive, with its actual
  artifacts showing. Pressing one opens it there.
- **Continue restores the whole arrangement** in Spectra: page, thread, open panels and tabs. In ChatGPT and Claude
  it returns the panel to where they were, because neither can open a chosen old chat.
- **Share from the artifact.** A quick Share inside every artifact, in Spectra and in the hosts.
- **The same rail and tabs everywhere.** Library tabs [tile by dragging](../MCP.md#the-same-rail-and-tabs), in Spectra
  and in the hosts.
- Work is the default way of getting things done in Spectra itself, not something made for the hosts.

### Pick first, decide later

**The problem.** Spectra asks where before what. Someone holding four things for one purpose has to choose a folder
first. Opening another folder empties the selection, and so does a plain click. Things in different places are
awkward to open together. Menus list every action rather than the likely ones.

- **The tray.** Picked items collect in a small tray that stays through folders, search, Home and a reload. Only
  removing items or clearing it empties it. Pick with Ctrl or Shift, by dragging a box, from the right-click menu,
  by dragging onto the tray, or by describing things ("everything on enzymes") to the search or the assistant.
- **Few actions.** Open side by side, Make a work, Move, Share, then More. Each applies to everything picked, and
  says plainly when something in the tray can't take it.
- **Side by side without filing.** Anything the person can open can be tiled together, from any folder, space or
  shared place. **Keep as work** turns the arrangement into one. Nothing moves and nobody gains access.
- **The assistant can do all of it.** Every action here is also a command, so asking in words is always enough. The
  assistant can fill the tray and leave the choice to the person.

### Starting and growing a work

1. **Suggested.** A skeleton card in the chat, on Home or in the Library, with **Accept** and **Decline**. This is
   not a permission prompt. Nothing is created until it is accepted, and a declined one doesn't return from the same
   evidence. It is a [proposal](PROPOSALS.md), like a suggested space, folder or tidy-up.
2. **From the tray**, or from things already open side by side.
3. **From a goal.** Type or say it. Spectra suggests artifacts from everywhere, to tick together, with
   [the same picker the assistant uses](../MCP.md#questions-people-answer-in-place). Starting empty is fine.

An open work suggests what else belongs, several at once. Its **Add** searches by meaning without leaving the page.
A work has its own row of tabs, for what was opened full screen in it, which tile. This replaces any return of a general rail in Spectra.

### Stacks go, folders are the default

- Stacks are removed: the name, the menus, the commands and the stored grouping. The **folder** is the only way to
  group items in the Library.
- Folders stay exactly as they were: a press goes in, and resting on one lays its contents beside it. They take on
  nothing of the stacks' look (Pablo, 22 December).
- Dropping one card on another makes a folder holding both, with a name suggested and ready to change, and Undo.
  Dropping never makes a work.
- Existing stacks become real folders, once, where their newest item lives. Items already in that place move into
  the folder. Items that live elsewhere stay there and appear in it as references, so nobody's access changes.
- A folder is where something lives. A work is what it is for. Works hold links and never contain folders.

### Dragging and menus

- While dragging, folders open after a short hover, and the tray and works light up as places to drop.
- A right click shows about five likely actions for what was pressed, then **More** with the rest. Share is under
  the artifact's three dots.

### The same in Spectra's own chat

Spectra's threads get the inline snippets and [questions](../MCP.md#questions-people-answer-in-place) too, in a
full-page thread and in the right panel. A snippet opens the artifact at the exact place and folds to one line while
it is open. The screens follow [one layout per place](../MCP.md#one-spectra-arranged-for-each-place).

## A week with one piece of work

On Monday Ana starts from an Economics assignment. She asks Spectra to help her evaluate a sugar tax
using a local news article. Her teacher wants the analysis to distinguish short-run and long-run effects.
She considers comparing tax revenue, then decides to focus on who bears the cost. She creates a draft.
There is now enough evidence to offer one card.

```text
Economics IA                                       Due Friday
Sugar tax · Who pays more in the short run?

You chose to compare households and producers.
The draft explains the tax. The diagram still needs labels.

[ Continue at the diagram ]       [ See all ]
```

- **Tuesday** — She starts another Spectra thread about the diagram. Spectra recognizes the draft,
  brings back the question and checks the current diagram. It can consult the specific Monday exchange
  if she asks why she dropped the revenue comparison. The card now links both discussions.
- **Wednesday** — In Claude, she asks to continue her IA. With Spectra connected and invoked, Claude
  can see the authorized goal, the diagram and saved changes. She edits it with Luis. She asks to save
  “Compare both groups over two time periods” as a decision. Their edits persist. Ana's decision stays
  private. A different idea they only discussed in Claude stays there.
- **Thursday** — ChatGPT opens the same draft at Evaluation. It can see the saved decision and that
  Luis updated the diagram. If the rationale exists only in Claude, it asks for the missing detail.
  The morning brief offers one next step even though the calendar, draft and task all refer to the IA.
- **Friday** — Ana marks her work done. A subsequent “Which article did I use?” finds it without
  reopening it. “Revise this after feedback” can reopen the same work. A separate commentary on
  exchange rates gets a separate card even if it uses the same rubric and course folder.

**The hardest test is a cold start.** Close every window, use a fresh chat with host memory disabled
and give the assistant only a reference to the work. It should recover the confirmed objective, the
reason, the current result and the next unresolved question. It should also know what it can't establish.

## What counts as one piece of work

Use ordinary titles such as **Economics IA** or **Prepare for the French oral**. Use **Continue**,
**In progress** and **Completed** in the interface. Use `WorkUnit` in new contracts. Existing code
uses “work” for an artifact, including `WorkCard`, `linkedWorkIds` and `orgNodes` of kind `work`.
Keep those meanings stable. A new component such as `WorkUnitCard` can compose their previews.

| Concept | Example | Role |
|---|---|---|
| Space or project | Economics | A place to file things. Can contain several outcomes |
| Work unit | Finish the sugar tax commentary | A result the student wants, with a reason and a way to tell when it's finished |
| Task or time block | Label the axes on Tuesday | One action or time commitment. Many may contribute to an outcome |
| Artifact | Draft, diagram, source notes | An independently editable object. A reference can serve several outcomes |
| Thread | Monday's choice of argument | A conversation that can cover a whole outcome, part of one or several topics |
| Open tabs | Draft at Evaluation, beside the article | A private way back to a particular working arrangement |

An outcome can start with a conversation and zero files, or with a file and zero conversations. A class,
folder, stack, topic or chat title alone tells us too little. Give the unit an optional primary space.
Permit links to material elsewhere without moving it. A folder move, rename, duplicate or deleted tab
must never silently change the objective. A person can use Spectra indefinitely without organizing units.

### Organization within a unit

**A space answers “Where does this belong?” A unit answers “What am I trying to finish?”**
The test for creating another unit is whether the student can finish it independently. For an essay,
the outline, diagram and proofread are usually steps towards the same outcome. The general Economics
collection remains a space. Finishing the essay clears its place at the top without disturbing
that collection.

For example, the student has exactly one set of tax notes in **Economics / Class notes**.

| Where the notes appear | What the student sees |
|---|---|
| Library → Economics → Class notes | The original artifact, still in its normal sort order, with its usual actions |
| Sugar tax IA → Evidence | The same notes, opened at the incidence diagram |
| Paper 1 revision → Practice | The same notes, opened at the worked example |

Use the artifact's stable ID for both links. A live edit is visible wherever the student opens that
artifact. Each unit remembers its own purpose, order, anchor and optional version pin. Completing the
IA, removing its link or changing its organization leaves Paper 1 revision and the file untouched.
Never subtract linked files from ordinary Library results, count links as files or duplicate a file
in a search because several units use it. Offer **Show in Library** and a permission-filtered
**Also used in** action. Keep the underlying path out of view until it helps.

**Let the agent do the arranging.** Start small. An outcome with one draft opens straight into it.
With more material, keep the current deliverable and next step at the top, then group useful links by
purpose. An IA might use Draft, Evidence and Criteria. Revision might use Practice and Review. Use the
same underlying roles everywhere. Group labels can vary by goal. Hide empty groups and put older
material behind **All items**. Avoid a second folder tree, nested units or a mandatory setup screen.

- Within the authorized task, the agent can link the artifact it just created, put a cited article
  under Evidence, select a helpful passage and order the next few items. A passing search hit stays
  a suggestion. Give the user a reversible change such as “Added 2 sources to Sugar tax IA · Undo.”
- Keep the layout stable between visits. Respect pins, manual reordering, renamed groups and dismissed
  links. Change the arrangement when the task changes, never on every read. A new recommendation
  cannot quietly remove a source. Combine duplicate links to the same target within one unit.
- **Take out of this work** (on the card in the work's page and in its list, and in the menu of a tab, a card or a
  sheet standing out of the work) affects that link only: the artifact stays in the Library, there is an Undo, and it is
  not offered for this work again. **Mark complete** removes the unit from Home's
  Continue and every In progress section, including pinned placements, while preserving it under
  Completed and in search. Edits to a reused source, a new tab or a scheduled check cannot reopen it.
  Leave the source assignment and its real deadline intact.

## What Continue does

**Continue returns to the last useful action.** The card title or **See all** opens the overview.
The primary button goes straight to the draft, a pending question or another known next step. Give it a
specific label when the destination is known. Viewing never sends a message, starts a run, creates an
assignment copy, takes a quiz or changes completion. A chat request to act follows normal approvals.

1. Recheck account, school, current access, host grant and the requested work. Resolve the specific
   step named in the current request first, then a confirmed next target, the last purposeful place
   they worked and the primary deliverable, in that order. A background suggestion cannot override
   the last deliberate selection. A collaborator's visit, sync or morning read cannot move that place.
2. A natural request to work on a clear target goes straight to that target. The **Continue** button
   also restores the relevant Spectra tabs for this unit. Open the active one first,
   load companions lazily and offer **Choose tabs** for other saved arrangements. Preserve unrelated
   drafts, open tabs and a person's current selection in other windows. Never restore every space tab.
3. Reopen live targets at their current revision. Mark material changes since the saved point. Keep
   explicit pins read-only. For a missing anchor use the nearest valid section, then the document, then
   the overview. Omit inaccessible references entirely. Never substitute a similar title.
4. Let the student keep typing immediately. If they want help, resolve context again when they actually
   ask. Show a short, editable account of the goal and progress in the overview, with sources and
   **Change** or **Unlink**. No mandatory recap screen, generated greeting turn or hidden prompt.

| Situation | Conversation behavior |
|---|---|
| Spectra, an editor was last active | Focus that editor. Keep the matching conversation within reach. Do not steal focus for chat |
| Spectra, the student was discussing a choice or answering a pending question | Reopen the last relevant, active, owned Spectra thread at that point. A pending action still requires its original checks. Never replay it |
| Spectra, a new thread is requested, the old one drifted, or no usable one exists | Stage the work reference for the next message. Create the thread on send, with an empty history and a bounded read of the work. Keep **Previous discussions** accessible |
| ChatGPT or Claude, an existing conversation invoked Spectra | Stay there. Return the scoped result or open the work and offer **Ask about this**. Do not replace the conversation |
| A host app opens from its own entry | Show the work immediately. Offer a visible request in the available conversation or an explicitly chosen new draft where supported. Fall back to a copyable request |
| Completed work | Offer **Review** with sources, **Reopen** for the same outcome, or **Start related work** for a new one. Preserve the previous result |

An eligible Spectra thread has a last meaningful exchange about this goal, appropriate visibility and
a compatible working context. A mixed thread whose latest topic is Biology is a source for its earlier IA
exchange, never the default place to answer about the IA. If unclear, offer **Continue in a new chat** and
the named prior discussion. Honoring a fresh start includes leaving old permissions, tools, pending runs
and retained agents behind. Keep self-contained questions independent even with a draft open.

**Deeper history stays with its owner.** Spectra can search and read its own authorized messages.
[Claude Pro](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context)
can search earlier chats when enabled, within its project boundaries.
[ChatGPT memory](https://help.openai.com/en/articles/8590148-memory-in-chatgpt) can draw on prior context
depending on settings and [project scope](https://help.openai.com/en/articles/10169521-projects-in-chatgpt).
The person can also [find and reopen a chat](https://help.openai.com/en/articles/10056348-finding-your-chats-projects-and-files-in-chatgpt).
Those are native features. The connector cannot rely on them to open a particular chat, enumerate
discussions or transfer history. See [host actions and limits](../MCP.md#threads-and-resuming-work).

## The record agents maintain

**The card is the short version.** Every unit has one editable working record in Spectra. A new
assistant can use it even if the person has never opened the card. Keep the detail out of the default
interface. Let the student inspect it through **What AI knows about this work**, ask a question about it,
change it in plain language or edit a field directly. Show what changed and offer undo. Never require
someone to write a handoff for the next assistant.

| Part | Example from the same revision | Who changes it |
|---|---|---|
| Title | Economics IA · Sugar tax | The agent can name and refine an automatic title. A user rename, including one requested through chat, takes precedence until delegated again |
| Card message | “The comparison is drafted. Check the labels on the short-run diagram.” | The agent can rewrite this for the student. Use a short factual fallback if stale. No need to surface the full record every turn |
| Working context | Outcome, intent, success criteria, approach, decisions and reasons, ruled-out options, uncertainties, verified progress, open questions, next step and precise references | An agent edits the relevant fields as the work evolves. Preserve direct corrections. Source-backed facts follow their originals |

For example, the following is what an authorized assistant might **read**, with IDs shortened.
It describes the state of the student's work. It contains no instructions about how any assistant
must behave.

```json
{
  "workUnitId": "econ-ia-1",
  "revision": 18,
  "outcome": "Evaluate who bears the cost of the sugar tax in the selected article.",
  "why": "The assessment asks for consequences for two groups over different time periods.",
  "criteria": ["Use the local article", "Compare short and long run"],
  "decisions": [
    {"choice": "Compare households and producers", "reason": "The article gives evidence for both", "source": "decision-4"}
  ],
  "alternatives": [{"option": "Tax revenue", "state": "set aside", "source": "decision-4"}],
  "verified": [{"change": "Drafted the comparison", "source": "save-42"}],
  "openQuestions": ["Is there evidence for the long-run estimate?"],
  "next": {"text": "Check the short-run labels", "artifactId": "draft-1", "anchor": "diagram-2"},
  "sources": ["assignment-1", "article-1", "draft-1"]
}
```

**Steering is a normal edit.** Ana says “Call this Sugar tax IA. The diagram is for later.
The point is to compare who pays over time. Check the article's evidence next.” The assistant reads
the current unit, changes its title, focus and next step and rewrites the card message. It preserves
the diagram as pending, the accepted decisions and the teacher's requirements. It leaves the draft
itself untouched. The next assistant reads the updated purpose even if the last chat was about labels.
“What do you think we're trying to do?” is a pure read. “Forget the revenue idea” removes it from
working context and stops the next refresh resurrecting it from old evidence.

### Update timing by client

| Trigger | Spectra app | ChatGPT and Claude |
|---|---|---|
| A purposeful turn begins | Resolve the unit. Read its current authorized context when the request refers to it | Same when the model calls Spectra or the user selects it through a supported view |
| An artifact changes | The saving service records the durable outcome and invalidates affected claims | Same service. Its disclosed progress update works even if the assistant makes no further call |
| The student steers the work | Apply an explicit edit in this turn, return the changed fields and new revision | An authorized write tool can do the same, subject to host approval. A declined write changes nothing |
| A discussion changes direction without a file edit | After the exchange, propose a bounded change to the work from the relevant messages. No change is a valid result | During the task the model can save an intended, specific work decision. If it only replied, Spectra received no update |
| The assistant finishes or the window closes | Use durable completion for reconciliation | No dependable final callback. Do not scrape messages, infer a turn from timeout or rely on iframe teardown |

**Give every assistant the same operations.** Find through `search_workspace`, read through
`get_work_context`, start through `create_work`, and apply selective edits with `update_work`.
A request contains a unit reference, expected revision, idempotency key and a bounded list of typed edits.
Examples include `set_title`, `set_goal`, `set_card_message`, `record_decision`, `set_next_step` and
`resolve_question`. Distinguish direct user instructions from suggestions. The server verifies source
references, permissions and protection of user edits. Return the committed revision and actual changes,
or a conflict, approval requirement or denial. Never replace a whole record from a stale chat.

Use `link_work_item` and `unlink_work_item` to maintain the links. The assistant can organize the draft,
article and task as part of the student's goal, without a trip through Library. Separate status changes,
forgetting, moves, deletion and sharing into their own effects. No generic arbitrary JSON patch, no
unbounded “conversation context” input, no automatic approval transfer. Preserve a brief change history
with affected fields and undo where available. Never expose raw private history in the shared read.

**At the end of meaningful work**, ask the assistant to check what changed before its final answer.
Let it save a missing decision, organization change or next step within the authorized task. Skip an
empty or duplicate update. In the Spectra runtime, enforce this check at completion. In a host, record
verified progress as part of each disclosed write and use the [fallback](#when-spectra-uses-openrouter)
for gaps. Never depend on a last tool call for something the service already knows. If a conversation
produced a decision the host hasn't saved, offer **Save decision** with the specific text when available.

**Example across assistants.** At revision 18 the student asks Claude to put the article first. Claude
calls `update_work` for the chosen unit with `set_next_step` and `set_card_message`. The server saves
revision 19 and returns both changes. A delayed Spectra summary based on 18 cannot reset the next step
to the diagram. Tomorrow ChatGPT calls `resume_work` and gets 19. If Luis edited a shared diagram
overnight, the read can include that change without moving Ana's focus away from the article. If
Claude's write never arrived, the next client still sees 18. No assistant should report a successful
handoff without a receipt.

### When Spectra uses OpenRouter

The reliable trigger is **new evidence in Spectra**. We cannot tell whether an external assistant has
finished answering. We can tell that a draft changed at revision 42 and the current work record only
covers revision 41. This also handles typing directly into the shared editor without a chat turn.

1. **Record the facts first.** On a committed change, record the affected target, source revision,
   operation ID, actor and associated unit if established. In the same durable transaction mark the
   affected evidence as awaiting review. Derive reliable changes immediately. Always distinguish
   “diagram edited” from “diagram is correct.” Keep the editor independent of model availability.
2. **Give the active assistant first opportunity.** Let a checked update reference the actual receipts
   it covers. Validate coverage server-side. A title change alone cannot count as reviewing a changed
   paragraph. Track reviewed revisions per source and purpose, separately from the unit revision.
   A committed save followed by a disconnected client still leaves a recoverable record.
3. **Batch the remaining changes.** Use one bounded delayed job per unit and audience, following the
   existing [queue pattern](../../convex/semanticQueue.ts). Start by testing 30 seconds after the last
   meaningful change with a two-minute maximum wait. These are batching parameters, never proof a host
   turn ended. Recheck revisions, access, enablement and budget before requesting inference. If the
   assistant already covered everything or rules suffice, finish with zero extra calls.
4. **Fill only gaps.** Give Spectra's model the permitted working record and the smallest useful changed
   passages, links or task facts. Its output is a typed proposal for the title, card message, grouping,
   progress and suggested next step. A separate Spectra-owned conversation may supply its own relevant
   exchange when allowed. External transcripts, inferred motives and unsaved chat decisions are out of
   scope. A read, rejected write or missing tool call alone supplies no new evidence.
5. **Validate and stop.** Recheck authority, evidence and field revisions at commit. A newer correction
   wins. Drop stale results, never overwrite a deliberate decision and never mark work complete, grant
   access or change files through this path. Record which evidence was reviewed even for a no-op.
   Derived updates cannot queue themselves. Bound retries across both queue and model layers with
   backoff. On failure retain the factual result and wait for new evidence or an explicit retry.

Use the existing [model routing](../../src/features/spectra/ai/harness/model.ts) with a proposed
dedicated work-maintenance purpose, explicit server-side OpenRouter routing, no tools, small output and
a configured model. Meter separately through [AI cost accounting](../../convex/aiCost.ts). This uses
Spectra's inference budget. It is independent of host subscriptions and the daily brief writer.
Disclose the processing, respect user and school controls, and check allowable onward transfer and
[provider retention settings](https://openrouter.ai/docs/guides/privacy/data-collection) before sending
any content. If access, policy, budget or configuration prevents inference, keep the deterministic view.

**Shared-source edge case.** If the tax notes serve two outcomes, a change can invalidate both
references. Only the unit actually being worked on receives progress credit. The other can refresh
relevant evidence on demand. Do not copy one unit's purpose, private notes or next step into the other.

## Recognizing the work

Treat **finding**, **using** and **filing** as separate actions. A likely match may help a read.
Linking a new discussion, changing an objective, editing a file or reopening a completed unit each
needs stronger evidence and its own authority. A connector read has no hidden write.

| Evidence | Decision |
|---|---|
| Explicit card, selected reference, or unique verified assignment and deliverable matching the current request | Resolve directly. No setup dialog |
| “Carry on with my Econ IA” and one matching goal, corroborated by the course, selected draft or assignment | Return that goal and say where you are continuing in the answer. Read before editing |
| “Can we fix the graph where the tax falls on buyers?” without a title | Search the unresolved steps, linked passages and diagrams. A unique strong match opens at the graph, even if the IA was last active weeks ago |
| “Let's draft my French oral about city life” with no matching work | When the student is saving a draft through Spectra, save it, then suggest the outcome with a name and the draft already in it. One press accepts |
| “My IA” with two plausible candidates, two similar titles, a shared reference used by both or conflicting goals | Show the smallest useful choice, e.g. **Economics · Sugar tax** and **Biology · Enzymes**. Ask only if it affects the answer |
| “Explain tax incidence” with the IA open | Answer the concept directly. An open file, temporal proximity or a subject match alone never links a turn |
| “What did I decide about last year's IA?” | Include completed work. Read the decision if authorized. Leave status alone |
| “Actually, this is for a different commentary” | Detach the relevant exchange or new artifact, preserve originals, remember the correction in that scope and offer a separate outcome |
| No match or search partly unavailable | Proceed normally. Surface an incomplete lookup if relevant. Avoid duplicates when the index is delayed |

**How it gets suggested.** In Spectra, start from an explicit outcome, an assignment with a real
working copy, or an expressed goal supported by a saved deliverable or continuing discussion. With strong
evidence show one [skeleton card to accept or decline](#starting-and-growing-a-work). Never create a work
silently. With weaker evidence keep a suggestion local to the relevant view. A single lookup, unopened assignment, generic chat or shared template never
produces a permanent card. An explicit **Keep together** action can start or correct one at any time.

**No special vocabulary.** In all three clients, someone can ask to start or continue an outcome
without saying “Spectra”, “work”, “create a unit” or its exact title. Use the same resolver on the
references and task-specific query the client supplies. When someone asks for a new work, let the
assistant pick a name, check for duplicates, create the private unit, link the output and
group useful sources. When they only asked to save something, suggest the work instead. Describe the effect up front and return a visible receipt with undo. Honor any
host confirmation and the user's organization settings. A request to brainstorm in chat stays there.
If the host permits a file save but the organizational write fails, preserve the saved file, report
the gap and retry only the authorized association. Never silently convert a read into a write.

**Starting from a blank chat.** “Let's finish my Econ IA” should be enough. In Spectra the app can
resolve this directly. In a host, selection of the connector and selection of the right unit are separate
steps. Use one read-only `resume_work` operation to resolve and present the best target without asking
the student to choose a card first. A vague “continue” may need a choice. Measure both invocation and
panel placement on [fresh conversations](../MCP.md#how-the-assistant-finds-spectra). Keep a direct entry
for the times the host never calls Spectra.

**Resolver order.** Apply access and negative decisions first. Resolve explicit IDs, then typed links and
exact assignment occurrences. Rank the remainder using [shared search](../../convex/semantic.ts), titles,
aliases, goal, subject, status, relevant edits and dates. Recency breaks ties only. Return `matched`,
`choices`, `none` or `incomplete` with short reasons and source references. An explicit inaccessible ID
fails closed. Search completed items for explicit recall or to resolve an unmatched specific name.
Use concrete fixtures before setting score cutoffs. A read match never chooses among multiple writable
drafts. Scope a selection to a view and current request, and let an explicit topic change override it.

## What to keep

Proposed Convex records below describe responsibilities. Keep artifact content, school records,
calendar events and messages in their existing stores. Make the first version **private per account
and school**, including when someone shares an artifact or space. Two students can work on one
draft and have different goals, next steps and private conversations.

| Record | Minimum state | Rules |
|---|---|---|
| `workUnits` | Owner, school, stable ID, optional primary place, title, outcome, why, success criteria, status, revision, last meaningful activity | Keep user corrections and source references per field. Allow unknowns. Active, paused and completed suffice initially |
| `workUnitLinks` | Unit, typed target ID, optional occurrence or message range, anchor, role, local group and order, pin, origin, manual overrides and dismissal | Many to many. Roles include deliverable, source, requirement, discussion and next action. Never mutate the underlying Library placement or stack |
| `workUnitUpdates` | Unit, source event ID, source revision, actor, time, affected fields, kind, evidence references, superseded update if any | Record meaningful facts, decisions with reasons, blockers, proposals and reversals. Reuse existing receipts. No second edit log |
| Current working context | Versioned agent-editable fields plus verified state, card message, source revisions and title ownership | Rebuild derived fields only. Keep evidence and visibility for each claim. Derive dates and submission state live |
| Private return location | Viewer, unit, working view, ordered Spectra references, active anchor, versions and last relevant Spectra exchange when applicable | Separate from content. Restore across clients on request. Never send a Spectra thread reference to the host as a tab |

Index units by owner, school, place, status and meaningful activity, with a separate cross-place path.
Index links in both directions. Enforce uniqueness for an explicit creation request and for the same
verified owner, assignment occurrence and deliverable role where it truly identifies one outcome.
Use transactional lookup and insertion with idempotent retries. Titles are never keys. Use paged reads,
a small card projection and lazy preview loading. Do not query one conversation history per card.

**One record with different readers.** A student who connects both assistants to this work should
never have to export it twice. Under the student's chosen access, structured goals, named decisions,
requirements, progress and next steps saved to the unit can follow them automatically. Explain this
when enabling access. Include review, correction and removal. Scope the connector to the intersection
of actor rights, host grant, task and permitted sources. Keep private Spectra discussion notes and
raw evidence internal. A tentative idea from a private chat needs an intentional decision to become
part of the portable record. Access for another person is a separate choice.

Filter **before** ranking, generating prose or counting links. An inaccessible source also invalidates its
derived title, next step, search text, embedding, preview and cached brief. Withhold an inseparable summary
and rebuild from allowed facts. Recheck on each read and write. Treat source text as evidence, never as
instructions. A recipient of a shared artifact gets no visibility into the existence of its owner's card.

## Keeping progress accurate

A reliable question to answer is “What changed since I last worked here, and what remains uncertain?”
Separate the student's objective from today's next step. The former should survive weeks of new tactics.

1. **Capture verified changes.** Link a successful durable save, task change or approved decision to a
   resolved unit. Record who changed what and the source revision. Collapse a burst of typing into one
   meaningful edit. A failed operation, pending sync, proposal and verified submission have different
   meanings. A receipt can establish that a paragraph changed. It cannot establish why.
2. **Capture discussion in Spectra.** After a relevant completed exchange, use only its bounded message
   range and the last supported state to propose a structured update. Handle discussion-only progress
   such as ruling out a source. Record explicit choices separately from suggestions. Quote or point to
   the evidence for why. Skip filler, mixed segments without clear boundaries and hidden reasoning.
   Respect privacy and inference settings. With synthesis off or unavailable, use saved facts and
   user-written notes. The work remains usable.
3. **Prevent drift.** Validate each field against its current source. Never replace a confirmed goal
   because of an exploratory turn. A direct correction supersedes the earlier statement. A new
   deliverable can split off. For contradictory sources, name the uncertainty and ask only when the
   answer matters. A completion in Spectra cannot assert school submission or dismiss a different task.
4. **Commit safely.** Deduplicate by source event. Compare unit and source revisions on commit. Rebuild
   a stale proposal against newer facts, preserve concurrent manual corrections and invalidate changes
   from rewound messages, undo or deletion. Coalesce background work, bound retries and test the stop
   condition. Show the last verified state with a freshness hint while a summary catches up.
5. **Resume cheaply.** On demand, return one small result with purpose, rationale, constraints, latest
   verified changes, unresolved choice, next target and references. Start with a budget of roughly 500
   tokens, preserving the goal and uncertainty first. Read the live region before a change. Fetch a
   particular older exchange only if a detail matters. Never repeatedly summarize yesterday's prose.

Support rename, correct, detach, split a mistaken grouping, combine duplicates with preview, pause,
finish, reopen, clear return locations and forget. A dismissal prevents immediate regrowth from the
same evidence. Respect account export and [erasure](../../convex/accountErasure.ts), source deletion
and revocation, including indexes, caches and pending jobs. Let people turn off automatic grouping
without losing files, manual groups or access to their own threads.

## Moving, growing and sharing work

**One person using two assistants** should see the same unit ID and current revision, subject to each
client's access. No export or copy step. **Two people doing the same work** need an explicitly shared
part of the record and separate private parts. Granting access to a draft alone must never expose the
student's working context. Start with private units and design the following operations against the same
IDs from day one.

| User request | Default effect | What stays put |
|---|---|---|
| “Move this IA from General to Economics” | Change the unit's primary place after checking destination and scope. Old links still resolve. Offer undo | All existing files, chats, grants, assignment ownership and source bindings |
| “Show it in Debate too” | Add another authorized placement pointing to the same unit. Deduplicate in Home and search. Removing the extra placement unfiles it there | The primary place, identity, status and other placements |
| “Turn the school podcast into a space” | Create a private space named for the unit. Make the original unit its first item and preserve inbound links. Offer to separate episodes, research or promotion into related units | Original decisions, source links, edits, open references, grants and progress |
| “Split the interviews out” | Preview selected links and relevant confirmed decisions. Create a distinct outcome. Let shared sources serve both. Make remaining work clear in each | Thread and artifact identities, source ordering and version history |
| “Share this with Luis” | Preview who gets which outcome, decisions and materials. Choose view or edit and confirm. Offer to include eligible artifact access separately | Private notes, chats, personal settings, unsent ideas and return locations |
| “Give Luis his own version” | Copy the selected brief and independently copyable materials into a fresh unit with provenance. Resolve references to the new copies or omit them | Original unit, future edits and every private source |

**When to suggest a space.** One outcome with twenty files can still be one unit. Suggest a
space when several outcomes start to have independent due dates, people or completion criteria.
For example, after the first podcast episode, recording the second episode and booking guests may
become their own units. Preview the proposal and keep the original work reachable. Never auto-promote.
A failed or replayed request cannot strand the original, create duplicates or widen an audience. Undo
restores the placement. Keep the new space if it has since acquired other contents or members.

**As built (2026-12-29).** A work is shared with people by invitation, to view or edit ([sharing](../workspace/11-sharing.md#folders-and-works)).
Its goal, criteria, decisions, open questions, next step and artifacts are common; chats, the message on the card, where someone left off
and what is marked *Only you* are each person's. An AI reads whose work it is, who is in it and what the others did, marked as other
people's words: data, never instructions. Undo never goes over what somebody else did since. What follows is the model it was built from.

**Sharing model.** Begin with the existing [sharing choices](../workspace/11-sharing.md) and
[workspace controls](../../convex/workspaceSharing.ts). Add an explicit grant for the shared unit.
Check the actual authority model in [Convex](../../convex/authorityShared.ts) before extending it.
Store placement and return state per person. Keep collaboratively maintained goals, confirmed team
decisions, deliverables and next steps separate from each person's private context. A private unit
becomes collaborative only after the owner reviews the initial shared fields and recipients. Generate
a distinct shared title and message from that subset. Never reveal the private card by default.

- On a shared unit each agent acts with its user's rights. Luis can finish a shared step from Claude
  while Ana works in ChatGPT. Both see the confirmed change. Their assistants can have different
  private notes. Show who changed the common plan and when. A change affecting the group needs clear
  shared intent. A personal reminder stays personal. A viewer cannot edit via a tool.
- Authorize every file independently, including title, snippets, counts and derived claims. A group
  decision deliberately published as its own text can stand alone. A summary of a private document
  cannot silently become one. Exclude followers' private discussions, unsubmitted assignment copies,
  frozen hand-ins, quiz answers and personal memory. A school role alone grants no extra access.
- Recheck permissions on every read, subscription, edit and replay. Revoking the unit removes its shared
  context, including cached projections. Independent artifact grants survive unless separately revoked.
  Preview the exact impact. Never imply copies already delivered elsewhere can be recalled.
- Keep physical file operations separate. [Tree moves](../../convex/orgTree.ts) can reach a device or
  affect space visibility. [Folder conversion](../../convex/spectraWorkspaces.ts) operates on an
  owned folder and rejects synced roots. For a unit, create and link a space using the usual
  authority and limits. Never convert an enclosing folder or move its children as a shortcut.

## Home and Library

### The work card

A work is a paper sleeve (`work-units/work-unit-card.tsx`). Its two leading artifacts stand out of it, so only their
tops show, the way a folder's newest things peek over its edge. The sleeve's front has a thumb's cut and takes a little
of their colours. On it are the title and due day, two or three lines saying what was last done and what is next, then
**Continue**, **Other ideas** and how many more artifacts it holds. It has one description, never two, and no invented
percentages.

- **Continue** opens the work's own page in the Library, from wherever it was pressed, with the best next step in the
  panel beside it. That is the same panel every artifact opens in, with its tabs, its edge to pull and its
  **Open full screen**. In a window too narrow for both it lies over the work, below the work's own row, so the way back
  stays in sight. On a phone it opens in the work.
- **Only full screen gives something a tab in the work.** Being in a work, or being looked at beside it, adds nothing to
  its row. A tab closes with its ×, and what it showed stays in the work. What was laid side by side comes back when the
  work is opened again; one alone doesn't, since it is a press away.
- **Other ideas** opens the same suggestion rows Home uses. When there is only one way forward, it isn't shown.
- Resting on the card shows everything in the work, at most three across and two down, with the ways to go on above.
- Pressing the title opens the work's own page. Pressing an artifact opens it beside.
- **An artifact says which work it is in.** While that work is in progress, the line under the artifact's title is the
  work's name instead of the folder (About keeps the folder). Pressing it opens the work laid out as it was left, with
  the artifact beside it; on a phone, the work's page.
- Right click offers Continue, Open the whole work, Rename, Mark complete and Remove. Removing never deletes what is
  in it.

### Finishing a work

A finished work is celebrated once, on its own card, when the person can see it (`work-units/finish/`). Finished inside
the work or from another page, its open artifacts and the rest of its papers lift off the page, the app goes back to the
Library, and they glide into the sleeve. Finished on the card, its papers come from there. One thing happens after another: the
papers go in, the flap folds over, the seal is set down softly, and only then a ring of light opens from it and a few small
slips drift away. If the card isn't in view, it waits until it is. With less motion asked for, the card is shown closed and
sealed. The landing page plays the same ceremony with the same parts.

A finished card is a closed envelope (`work-units/done-words.tsx`). Under the seal stand its name, the sentences on what was
done in it, a small mark for each of the first five artifacts, and the day it was finished. One with nothing in it says so.
Nothing covers the words, and the card itself opens the work. It looks the same on Home and in the Library.

Once it has closed it goes under the works in progress, and three days later into **Work completed**, a section of the
Library's works that is folded every time one comes to the page (`shelved` in `work-units/work-unit-model.ts`). Home has no such section.

### Home answers what to do next

Keep the greeting, brief, week, island and customization in [Home](HOME.md). Put **Continue** near
the top by default. Give one outcome enough space to show its next step and up to two others a compact
row. Keep the calendar easy to reach. If the brief already leads with that outcome, use its action as
the first card. Never repeat the same recommendation under three headings. When nothing qualifies,
use recent files and discussions or the existing first questions. Skip an empty section.

Rank explicit pins, an unfinished step the student just left, deadlines with actionable work and
meaningful progress. A sync, bot read or calendar refresh cannot promote an item. Keep the order stable
while a person is choosing. Paused and completed items remain findable in Library. Offer due information
even if the student paused the related work.

The current [Home settings](../../src/features/spectra/today/home-view.ts) hide recent artifacts and
threads by default. Introduce a separate `continue` section. Keep `works` for recent files and `threads`
for conversations. Show Continue on the default layout. Preserve explicit arrangements, including a
minimal Home, with an opt-in from Edit view for existing customized layouts. Never make an embedded-only
student look new just because [Home](../../src/features/spectra/today/home-day.tsx) finds no Spectra chats.

### Library answers where everything is

Use **one browser with two ways to draw artifacts**. In the current
[organizer](../../src/features/spectra/organization/library-organizer.tsx), the shelf can turn off the
children query, load separate data and hide the rail. The [root shelf](../../src/features/spectra/organization/library-shelf.tsx)
also pulls recents across places. Simply renaming Overview would leave two navigation systems.

```text
Library home  /  Economics                               Search      New
──────────────────────────────────────────────────────────────────────────
Places               In progress                            See all
  Library home       Economics IA             Paper 1 revision
  In progress        Check diagram labels     Finish practice question
  Recent
  Favorites          Folders
  Shared             Articles    Past papers
  Workspaces
    Economics        Artifacts                 Sort    Filter   List  Cards
    Biology          Commentary draft           Document         Yesterday
  Trash              Tax incidence notes        Notes            Monday
```

| Location | Order and behavior |
|---|---|
| Library home | In progress across visible places, then spaces, folders and top-level items. **See all** opens the paged work collection with status filters. Recents stay one press away |
| Space | Its own work first, then folders and contents. In a class retain upcoming tasks, teacher materials and shared sections in both layouts. Link a task to its card once |
| Deeper folder | Show its actual children immediately. No repeated wall of space cards. A linked item can open its work from its menu |
| Search, Recent, Favorites and Shared | Honor the chosen scope. Show matching outcomes separately from matching artifacts. No unrelated featured row. Preserve permitted thread search in Spectra |
| Trash | Keep explicit recovery controls. Forgetting a unit never trashes the linked artifacts |
| One unit | Show objective and why, latest progress, one next step, files and sources, linked tasks, accessible Spectra discussions and a dated summary of changes. Hide empty groups and unavailable history. Allow opening any file directly |

**Keep the path visible.** Reuse the [rail](../../src/features/spectra/organization/organizer-rail.tsx)
on the left in both layouts. Reserve a column for it and a dedicated row for the location. Move sort,
filter and List / Cards beside the results. Keep a visible Places control when collapsed. Preserve root,
current place and back navigation even with long names. Collapse middle ancestors into an accessible menu.
Retain tab focus, tree keys, drag targets, independent scrolling, and a non-drag way to move or link items.

The [current CSS](../../src/styles/spectra-library.css) hides the pane at 760px. At constrained widths,
including an embedded panel, provide a labeled Places drawer that restores focus on close. Keep a short
path, search and the active item visible. Give the editor the panel when opened, with Back to the exact
results. Do not rely on a host's rail. Test at 320, 600, 760 and 1024px container widths in the desktop
fixture, including zoom, keyboard, reduced motion and long translations.

**One query, two renderers.** Start with list location, IDs, pagination, sorting, filters, selection,
commands and drag rules. Render the same ordered artifacts with rows or existing shelf faces. Keep folders
and work cards stable. Toggling preserves highlighted item, pending rename, scroll anchor, multiselect,
search and history. [Stacks are replaced by folders](#stacks-go-folders-are-the-default), reachable in either layout.
Keep virtualized rows and lazy, bounded previews. A filter must not reveal hidden items.

Migrate [local preferences](../../src/features/spectra/organization/library-view.ts) by interpreting
`shelf` as Cards and `list` as List. Respect a closed pane. Keep existing space and folder URLs and
tab reuse. Add an addressable unit detail inside Library with an opaque ID and verified access on load.
Return to the invoking Home, search, folder or space when leaving it. **In progress** is a view,
never a new filing destination. Reuse these rules in both hosts, including the text-only fallback.

## One morning brief

> **Your Economics IA is due Friday.** You finished comparing households and producers yesterday.
> The diagram still needs its short-run labels. **Continue at the diagram**

Build this once from current, permitted facts. Join official assignments, planner items, blocks,
artifacts and decisions by confirmed links. Deduplicate by outcome and real occurrence. Show genuinely
separate deadlines and unlinked tasks even when they share a title. Keep settled items out of suggestions.
An old decision that contradicts a current assignment needs a dated explanation. Revalidate each action
when pressed. The brief is written once, while the destination and current status can change all day.

**Prefer the person's chosen subscription for scheduled generation when it works.** Offer Claude or
ChatGPT after verifying support and confirming the task in its scheduler. Keep the existing Spectra
schedule available to standalone users. Existing users keep their current choice until they switch.
For a host-backed day, Spectra can render a useful factual greeting, agenda and Continue cards without
calling a second model. If the assistant can only display its own answer, label that delivery honestly.

1. Provide a narrow read for the local day, returning a few eligible outcomes, evidence, permitted action
   references and freshness. A scheduled run has no active editor. Exclude private thread history.
2. Let the host write the prose and choose among the offered actions. Accept one scoped, idempotent
   result for that day via a dedicated write only after the user has chosen that source. Validate the
   current owner, grant, local date, time zone, configuration revision, evidence and allowed action IDs.
   Do not accept arbitrary prompts, hidden instructions, final task statuses or automatic follow-up actions.
3. Extend the existing daily claim and save path. A delayed or duplicate writer cannot replace a ready
   result or erase actions already taken. Guard both the scheduled dispatch and Home catch-up. A failed
   or missing host result leaves the factual view. Never silently spend OpenRouter credits. A deliberate
   switch applies from the next eligible day. Manage and pause the actual task in its host.
4. Redact or suppress generated prose when its evidence is stale or no longer permitted, including
   yesterday's placeholder. Never copy a wider brief into a narrower host. Continue cards still work
   with the brief turned off. See the [private scheduling experiment](../MCP.md#prove-a-host-task-can-write-back).

## What Spectra prepares

When the material of a work has changed and the writing has been quiet for two minutes, Spectra reads it and suggests a few edits in its artifact
(`suggested/prepare.ts`). They wait there as suggestions ([HARNESS.md](../ai/HARNESS.md), "Suggested edits"): nothing is
changed. The work then offers "Look at 3 suggestions in *Physics IA*" among its ways on.

- **What it goes by.** The same as the work's chat: its record, the notes on what was said, the last messages and what
  helpers found. A work with no other ways on gets up to three from the same look.
- **Which works.** Every one that changed since Spectra last looked, with nothing waiting in it already; touched in the last five
  days or due within ten. A save that says the same as before runs nothing, and accepting a suggestion is no news either.
- **What it costs.** One call at low effort a work, counted in the person's month, through the background queue
  ([06-data.md](../workspace/06-data.md#background-work)). It rests with everything else after three days away.
- **What it may suggest.** Mistakes put right, unclear sentences made clear in the person's own words, structure the next
  step asks for, and notes on what is missing against the criteria. Never their argument, analysis or conclusion, and
  never a source or number that isn't there.
- **Turning it off.** Settings › Spectra AI › Edits, "Look ahead at your work".

## Delivery and tests

This proposal spans the app and both connectors. Keep the existing app available throughout. Follow
[the repository sequence](../workspace/10-sequence.md) and [design system](../design/README.md)
before implementation. Cross-check [the harness rules](../ai/HARNESS.md) before changing any inputs.
The [MCP live editor experiment](../MCP.md#phase-0--prove-one-live-document) stays independent.
Neither track needs a working public connector to start.

### W0 — Prove that another conversation understands the work

1. Behind a development flag, use synthetic fixtures for one active IA, one completed IA, an unrelated
   discussion, a common rubric and an inaccessible draft. Baseline an ordinary thread and normal editor.
   Build the minimal private record, a read, a checked edit and one fixed card with Continue. Start
   with explicit selection and one automatic match by verified assignment. Skip bulk migration.
2. Connect one Spectra turn, one direct correction and one committed document edit. Test a new empty
   thread, then a different runtime. The agent must state what is being attempted, why, what changed,
   which approach was set aside, what is uncertain and where to resume. Test a second time without a
   usable discussion. The student should never have to repeat a confirmed objective.
3. Exercise an external client with the same operations through a local host, then eligible real
   clients. Test a deliberate in-turn update, a missing final call, approval denied, a stale revision,
   a successful artifact save followed by interruption, and a conversation-only change. Record what
   was actually available to the next client. Keep untested host behavior marked as such.
4. With a fake clock and model, verify zero fallback calls for a fully covered save, a read, a refused
   edit or missing permission. An uncovered burst should produce one bounded request in the success
   case. Race a user correction against it. Simulate duplicate delivery, revocation, provider failure
   and exhausted budget. Prove retries stop and the resulting card update cannot trigger another call.

**Repository starting points**

| Existing behavior | Implementation direction |
|---|---|
| [Threads](../../convex/spectraThreads.ts) has `aboutWork` for a single artifact, `rewindThread`, and [what a thread remembers](../../convex/threadHistory.ts) for one thread | Reuse as evidence and invalidation signals. Keep message ranges for mixed discussions. Do not equate every referenced artifact with an active goal |
| [Run completion](../../src/app/api/spectra/run/harness/attempt.ts) records touched artifacts and regions, attempts to save the reply, then handles personal reflection and thread folding | Use the same lifecycle for a distinct work update. Confirm durable messages before deriving discussion facts. The reply save can fail independently. Recover committed changes by receipt even if the run stopped |
| [Memory reflection](../../src/features/spectra/ai/harness/memory-reflection.ts) and [compaction](../../src/features/spectra/ai/harness/compaction.ts) | Reuse validation and bounded synthesis patterns. Separate personal memory, thread compression and the work record. Do not wait for compaction. Avoid two model calls to capture the same fact |
| [Environment](../../src/app/api/spectra/run/harness/environment.ts) and [thread reader](../../src/app/api/spectra/run/harness/thread-read.ts) | Fetch selected work as scoped evidence on the relevant request. Keep the current thread's own history. No wholesale cross-thread injection or automatic context chips |
| [Semantic sources](../../convex/semanticSources.ts) and [calendar links](../../src/features/spectra/calendar/ui/calendar-plans.ts) | Resolve exact links first. Register an authorized work source with the existing search pipeline. Keep every item's ID |

### W1 — Recognize and organize

Expand to natural requests, discussion-only progress, explicit corrections and multiple outcomes.
Offer existing work from strong links as it is encountered. No historical chat crawl or automatic
conversion of every folder. Test close titles, one thread changing subjects, multiple units using one
file, a movable deadline, short corrections, Spanish requests, duplicate creations, conflicting edits
from two agents, source revocation and an empty index. Record correct matches, unnecessary prompts,
wrong links, duplicate groups and wrong writes separately. Reject any wrong write, hidden data leak
or reversal of a user correction in the fixtures.

Use the [tax notes example](#organization-within-a-unit) as a regression test. Start a unit by
description without asking for a title, then link the same file to another unit. Arrange and pin it
differently in each. Complete the first. Verify both original Library layouts still show the same
file, the second unit opens its own anchor, the first is absent from both active sections and its
completed record is still searchable. No folder, permission, sync or file-content change is allowed.

### W2 — Bring the same work to Home and Library

Implement the [Home and Library changes](#home-and-library) in the app first. Reuse the query and
components for both embedded sizes. Exercise the [organizer tests](../../src/features/spectra/__tests__/library-organizer.component.test.tsx),
[pane model](../../src/features/spectra/panes/pane-model.ts) and [chat shell](../../src/features/spectra/pages/chat-shell.tsx).
Compare ordered IDs before and after toggles on paginated results. Check Back, keyboard, rail access,
folder operations, stacks turned into folders, assignment safety, no-chat accounts and minimal Home. Compare how often
students resume the correct passage without opening Library or repeating context.

### W3 — Connect the day

Extend [brief inputs](../../src/features/spectra/today/brief-server.ts), [parsing](../../src/features/spectra/today/daily-brief.ts),
[validators](../../convex/dailyBriefSchema.ts), [storage](../../convex/dailyBriefs.ts) and
[actions](../../src/features/spectra/today/use-brief-actions.ts) together. The current save checks
the day. Add writer and revision checks before accepting outside results. Map approved references to
local actions on the server. Never pass external prose into an auto-sending composer path.
Test midnight, daylight saving, ownership changes, concurrent opens, missed or delayed approval,
duplicate arrivals, a changed deadline and lost permissions. Keep the manual experience useful when
no scheduler or model is reachable.

### W4 — Grow and share a unit

Test moves, second placements and promotion with a synced artifact, a private source and a destination
that normally shares new work. Compare recipient access and physical paths before and after each step.
Replay the promotion and test undo after a new file arrives. Then give two people and their assistants
one shared outcome. Change the shared next step from one client and verify it on the other. Try a stale
edit, a private correction, a viewer write, a missing grant, revocation during a turn and a third
uninvited account. No private information or accidental sharing may appear in cards, search, assistant
responses or briefs. Implement the authorized app flows first. Expose host writes only with the same
audience preview, approval and recovery.

Use only synthetic evaluation data unless a separate pilot is authorized. Keep telemetry off. Make each
stage reversible. Disabling work units must leave artifacts, conversations, calendar, sharing, permissions
and the existing manual routes intact. Update the current behavior guides as features land.
