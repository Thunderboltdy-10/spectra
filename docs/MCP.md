# Spectra inside ChatGPT and Claude

**Execution guide · 21 December 2026, extended 22 and 23 December.** The full build is done and tested in ChatGPT.
[What the full build adds](#what-the-full-build-adds) says what it is,
[what testing taught](#what-testing-taught) what to keep in mind, and
[updates and submission](#updates-and-submission) what happens after a change.
Where those sections and an older paragraph disagree, they win. See also
[decisions recorded after review](#decisions-recorded-after-review) and the [work proposal](product/WORK.md).

> Open the work you already have, in the assistant you already use. Make a change together. Come back from
> another assistant or from Spectra and find the same work, with the change intact.

**Product decision.** Add ChatGPT and Claude as clients of the existing Spectra workspace. Keep spectra.ink,
the desktop Bridge, Spectra chat, its models, agents, cursor, editors and every current workflow working.
Today and Library are the two starting points. Aim to bring every useful existing operation into reach,
including work on a computer. A host limitation changes how the user reaches an operation. It never removes
the operation from Spectra.

**What follows the student.** A unit of work represents one outcome such as finishing an Economics IA.
One space can contain several units, and each can span many files, tasks and conversations. Agents
can edit a shared working record with the goal, why it matters, decisions, open questions, progress and
next step. The short message and title on a card are its visible face. Keep the detail available for
review. In this guide, **unit** refers to that outcome and **artifact** to one file or editable object.
[Continuing work](product/WORK.md) defines the product behavior for all three clients.

**Why start here.** A student should be able to try Spectra without migrating conversations, changing
subscriptions or trusting another assistant to remember them. The first proof is that a real document survives
a change of person, assistant and device. The second is that someone can find it again without scrolling up.

## How to use this guide

| If you are deciding… | Read |
|---|---|
| What was built, and its rules | [What the full build adds](#what-the-full-build-adds) |
| Why something works the way it does in a host | [What testing taught](#what-testing-taught) |
| Whether a change needs a new review | [Updates and submission](#updates-and-submission) |
| How the first test was run | [The experiment](#phase-0--prove-one-live-document) and [the collaboration path](#live-editing-and-presence) |
| What the user will see | [Entry and navigation](#entry-and-navigation), [inline objects](#inline-objects-and-the-working-panel), [search](#search-and-the-active-selection) |
| How a vague request reaches the editor | [Direct opening](#opening-the-work-directly-beside-chat) and [discovery tests](#measuring-discovery) |
| What can be shared | [Host capabilities](#what-the-hosts-actually-offer) and [workspace contract](#one-workspace-contract) |
| How the assistant knows what to do | [Memory](#memory-and-context) and [discovery](#how-the-assistant-finds-spectra) |
| What follows the user between chats | [Shared working record](product/WORK.md#the-record-agents-maintain) and [threads and resuming work](#threads-and-resuming-work) |
| What the agent can maintain automatically | [Update timing](product/WORK.md#update-timing-by-client) and [host writes](#agent-edits-to-the-working-record) |
| Who runs the morning brief or a scheduled action | [Schedules and results](#schedules-and-results) |
| How to move work in and out | [Files, Office and the Bridge](#files-office-and-the-bridge) |
| How to verify and release | [Private testing](#testing-without-a-directory-listing), [sequence](#delivery-sequence) and [release](#before-real-data-and-public-distribution) |

Use [WORKSPACE](WORKSPACE.md) and its [workspace chapters](workspace/) for current product behavior. Follow
[the existing sequence’s engineering rules](workspace/10-sequence.md) when starting implementation. This
proposal brings the connector experiment forward from the deferred read-only item in that sequence. It
doesn't reorder the rest of Spectra. Follow [the design system](design/README.md), [AI harness](ai/HARNESS.md)
and [testing guide](TESTING.md). If a plan and running code disagree, establish current behavior with a test
before extracting it. Preserve unrelated work in the tree.

**Status vocabulary.** “Existing” refers to the repository. “Documented” means the host publishes a mechanism.
“Conditional” means account, plan, platform, settings or host placement can change the outcome. An “experiment”
needs evidence on the actual client. Proposed names and numeric targets below are starting decisions for the
implementing agent. They are neither new public APIs nor measured performance.

## What the full build adds

Agreed on 22 December 2026, after the first test. The proof of concept works. It must now look and feel like
Spectra while sitting naturally inside each host. "Documented" and "experiment" keep the meanings above.

### Looks native, stays Spectra

- **From the host, automatically:** page background, text, lines, corner radii and the interface font, in light
  and dark. Leave the view's background transparent and read the style values and fonts the host sends
  ([Claude](https://claude.com/docs/connectors/building/mcp-apps/transparent-theming),
  [ChatGPT](https://learn.chatgpt.com/apps-sdk/changelog)). Log what each host really sends before choosing
  fallbacks. One exception: Claude's values name only its raised and sunk tones, never its page, so `host.ts` holds
  Claude's page colour (`#ffffff`, `#191919`).
- **One background everywhere in a host,** the host's own, in light and dark: rail, side and content alike. What is
  active or hovered in the rail wears the tone the content usually has, so it still shows.
- **From Spectra, unchanged:** accents, cards, icons, cursors, motion, layouts and document typography.
- Lay content out clear of ChatGPT's floating composer, using the area it reports as covered.
- The connection is called **Spectra**, never "Spectra Work". Work is one way of using it. If ChatGPT still
  refuses the name, use "Spectra.ink" there only. It opens on Home.

### One Spectra, arranged for each place

- ChatGPT and Claude use Spectra's real screens and components, never copies. Each place is treated like a device
  orientation: a **layout profile** says how things are positioned and what appears or stays out. Start with four:
  Spectra full page, Spectra right panel, host panel and host inline.
- A profile changes arrangement, density and which parts show. It never changes behavior, data, wording or names.
  Host-only differences live in the profile or the host adapter, never as a check inside a component.
- Edit Spectra once and every place follows. A complete replica of every page is not the aim. A page may leave
  parts out where they make no sense and link to Spectra instead.
- The [landing page](../src/app/landing/) already shows Spectra's real island, editor, calendar, Home brief and
  embeds with sample data. Keep it that way. Its branding and content change separately, later.
- On a phone, and in a panel narrower than 480 px, the view takes the phone's arrangement
  ([SHELL.md](design/SHELL.md#on-a-phone)): the same code as the site, with no island. Not yet tried in the phone apps
  themselves.

### The same rail and tabs

- Inside a host the view wears Spectra's own side rail and Library tabs, arranged for the space. There is no second
  rail made for chats: it was built, looked foreign and went.
- Dragging a tab onto the content tiles it beside what is open, using the existing
  [split layout](../src/features/spectra/workbench/layout/split-tree.ts), as in Spectra.
- The island stays out, because the host's composer is the place to write. A button that would write into the island
  hands its words to the chat instead ([`pass-on.ts`](../src/features/spectra/assistants/pass-on.ts)): a whole
  request is said as the person, an unfinished one is given to the assistant quietly with a line saying to ask in
  the chat. Buttons that only make sense with an island (**New thread**, **Use in chat**) aren't drawn.
- Threads can be read there. Opening one tells the assistant which it is.

### Inline views

- An assistant can show an inline view as often as it helps, including a small snippet of one passage, slide or
  table. Pressing it opens the panel at that exact place.
- A card never opens the panel by itself, and stays drawn when the panel is open: proposals, questions, passages and
  results of an answer are part of the conversation. Only a copy of the page that is already open beside it folds.
- The Home card shows the first three works that can be opened, soonest due first, and the rest behind **Show more**.

### Questions people answer in place

An assistant can ask with a real control instead of a paragraph. "Make a work for my IA" can be answered by a
search for the artifacts to include, right there in the chat.

| Kind | Used for |
|---|---|
| Accept or decline | A [proposal](product/PROPOSALS.md): a space, folders, a tidy-up or a work, drawn as it would be |
| Pick one, pick several | Radios and tick boxes, each option with a description or a real preview |
| Dropdown | One of a long list |
| Option plus own words | Any of the above, with a text field when none fits, or a note on the choice |
| Find artifacts, one or several | Search by meaning across everything the person can open, likely ones first |
| Place | Where something goes, with the usual place picker |
| Date and time | A deadline or a study block, showing clashes from the calendar |
| Amount | Length, difficulty or number of questions, on a slider |
| Order | Drag items into order |
| Compare | Two or three real versions side by side, choose one |
| Point at it | Choose a passage, slide or cell in the open artifact |
| Short form | Up to four of these together, answered once |

- One set of components and one contract, extending the [island's questions](design/ISLAND.md#questions-and-approvals)
  and the [`ask_user` tool](../src/features/spectra/ai/harness/tools/interaction.ts). It appears in the island, inside
  a full-page thread, inside a thread in the right panel, and inline in ChatGPT and Claude.
- An answered question folds into one line saying what was chosen, with **Change** while that still makes sense.
  Every kind works by keyboard and also accepts a plain typed reply.
- In Spectra the run waits for the answer. A host tool cannot be relied on to wait, so the answer is saved by
  Spectra and handed to the chat after the press. Which hand-over each host allows is an experiment.
- An answer is not a permission. What the person's permissions ask about still asks in the usual way.
- The assistant asks only when the answer changes the result, and offers likely answers first.

### Everything Spectra's assistant can do

- Offer Spectra's own tools and [command list](../src/features/spectra/commands/) through one shared catalog, so a
  new command reaches every assistant without separate work.
- Adding to a document (`add_to_document`) is separate from changing its words (`edit_document`), because hosts ask
  about the second and let the first through.
- Common operations are direct tools. The rest go through three general ones: **look**, **change**, and **risky**
  (delete, send, share). Each accepts only commands of its own class from the catalog, checked on the server. This
  replaces the earlier rule against any general command tool. Arbitrary API requests, a device shell and
  model-written markup stay ruled out.
- Show the result in the open view whenever there is something to see.

### Python for an assistant

`run_python` runs on the person's own device, as it does for Spectra's assistant (HARNESS.md, "Jobs on the device"). It
takes data from Spectra by id and needs Spectra open in a browser or the desktop app; without either it says so. The
assistant gets what the program printed and sees the graphs. They are not kept, because a kept file belongs to a run of
Spectra's own, so a graph can't go into an artifact this way yet.

### Fewer permission prompts

- The person's choice in Settings › Permissions counts here as well, checked on the server before a tool runs. What is
  off is refused, what asks shows Spectra's card, and email and invitations wait for Send on every profile. No tool
  changes the permissions themselves.
- Describe each tool honestly. Edits are versioned and can be undone, so they are not marked destructive. Deleting,
  sending and sharing are, and keep asking.
- Setup points to the host's own setting: "Always allow" in Claude, and
  [allow low-risk or all actions](https://help.openai.com/en/articles/20001495) in ChatGPT. Never work around a prompt.

### What the assistant can see

- When to use Spectra: anything the person would keep, hand in, study from or come back to, and any question their
  own things answer. A quick fact or an explanation stays in the chat.
- Send the open artifact and selection as context meant only for the assistant, so ChatGPT's composer shows no
  "Context" chip ([documented](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#background-context)).
  The menu under Spectra's mark says quietly that the assistant can see what is in front.
- Test that the assistant knows which artifact is open, and tells apart a request about it from one that isn't.

### Whose school data

No tool accepts a student, account or ManageBac user. Every read uses the account that signed in when the assistant
was connected, and Spectra matches that account to ManageBac by its verified email. Record ids are checked against
the same account. A test fails if any tool offered to a host gains such an input.

### A connection that only reads

The person can connect an assistant without the right to change anything. That is decided on the server and holds in the
open view as well as in the tools:

- The tools that write are not in the list, and the instructions say that this connection only reads.
- The view's own session carries the same right. Its database token is made from the Clerk template `convex-read`, and
  every public Convex function that writes refuses it ([`looking-only.ts`](../shared/looking-only.ts)); an action that
  only reads is made with `readingAction`. Its room in a live document is read-only, and Spectra's own routes refuse
  anything but reading.
- In the view, whatever would change something says once, calmly, that this connection only reads.

What must wait for the person waits here too: Careful, "Suggest it first" and an area turned off hold for every tool. A
card in the chat asks, and only their press on it answers. Work in a project on their computer can't be allowed from
ChatGPT or Claude.

### Files, images and other connected apps

- **Pictures:** `add_picture` puts one in a document, slides or a board, for both. It takes a picture from the Library,
  an artifact, an email, a connected drive or the web, through the same code as Spectra's own AI. ChatGPT can also hand
  over a picture from the chat.
- **Files:** ChatGPT brings them in where they belong (`add_file` with a place). For Claude, file and image transfer from
  the chat [needs a directory listing](https://claude.com/docs/connectors/building/files). Until then, accept text and
  markup the assistant passes on, or a file the person uploads.
- **What needs a device:** `view_pages`, `export_artifact` and `run_python` run on a device of theirs with Spectra open,
  never on a server. With none open, the answer says so within seconds.
- **In a view,** kept files such as a slide's picture load straight from the files Worker, which the view's security
  policy names. The Worker lets only spectra.ink send files to it.
- **Calendar, email and others connected in the host:** when asked, the assistant copies specific items into
  Spectra, marked with source and date. A repeat updates the same item. Spectra never reads those apps itself.

### The skill and memory

- One complete skill covers every ability, the host's own strengths worth combining with Spectra, and when to
  suggest connecting something. It suggests, never insists. It replaces the short draft further down.
- **First setup.** After its first answers the assistant offers, in one line, to add what it knows about their
  schoolwork. Nothing it remembers leaves the chat before a yes. Then `set_up` draws one card with the subjects, work
  under way, dates and facts to remember, added in one press and undone the same way. It is offered on two visits at
  most, and Home beside the chat has the same offer until it is hidden ([08](workspace/08-first-run.md)).
- Specific facts the person wants kept are saved to Spectra's memory, with its usual review. Never whole chats or
  summaries of them, which both hosts restrict.

### Connections and setup

- ChatGPT and Claude appear in Connections, and on the Passport under **Your other AIs**, one step at a time: what they know brought
  over, then Spectra opened inside them (`profile/assistant-guide.tsx`, with the steps of `connections/assistant-connection.tsx`). Setup takes the
  person there and comes back by itself ([08](workspace/08-first-run.md#another-ai-on-the-passport)). The steps follow each product's own page as it is now and are
  checked against it when it changes. Their plan used in Spectra is a step of its own, on their computer.
- No automatic pinning was found in either host. Everything must work without it.
- A connection lasts 90 days from its last use. Nobody has to stay signed in to Spectra in the browser.
- An expired connection link says so and offers a fresh one. It never looks connected when it isn't. A connection
  ended in Spectra shows "Spectra closed here" in the open view.
- **The other way round:** someone who finds Spectra in either host sees a short description and a link to
  spectra.ink. Opening it without an account shows a brief introduction and sign-up, never an error.

### Limits to design around

| Wanted | What happens instead |
|---|---|
| Spectra in Claude's empty tab | A tile on its Artifacts page, which can be pinned and opens a new chat |
| Continue jumping to an old ChatGPT or Claude chat | The panel in the current chat returns to where they were |
| Moving ChatGPT's floating composer | Our content stays clear of it |
| One-press install | Needs a listing. Until then the person pastes an address |

### What testing taught

Learned in the real ChatGPT on 22 and 23 December 2026.

- **The app description decides whether Spectra is used.** ChatGPT reads it before it looks at any tool, and on a
  follow-up message may not look again. A description that listed "essays, notes, quizzes" lost revision sheets
  whenever ChatGPT asked a question first. One that says what happens fixed it. Use this in the listing:

  > Where your schoolwork is written and kept. Ask for a revision sheet, study guide, essay, lab report, notes,
  > slides, flashcards or a quiz, and once it's clear what you need it is made here as a real document beside the
  > chat, to edit, print and study from later. Also your calendar, tasks and classes.

- **Say what a tool does, not how the assistant must behave.** ChatGPT checks descriptions and results for hidden
  steering. The first `set_up`, which asked for memory without a visible offer, was flagged, and rightly redesigned.
- **ChatGPT has its own flashcards, Library and slide pictures** and takes a bare request for them. Naming a
  subject or folder of theirs brings it to Spectra.
- **A view is kept by its address.** In development the address carries the build, so press *Refresh tools* after a
  rebuild. In production it is fixed (`ui://spectra/work.html`, `ui://spectra/card.html`).
- **Workers in ChatGPT.** A module worker can't open with an import from another address. One that starts from text
  and imports while running can. Python and file previews depend on this.
- **Files arrive from ChatGPT's own storage** (`oaisdmntpr…blob.core.windows.net`), which is allowed by name.
  OpenAI doesn't document the hosts, so an unknown one is refused and written to the log.
- **A quiz opens on Practise,** so the answers aren't on screen before the question.
- **Loading.** The view is compressed, its code and first data are asked for ahead, and one session is shared by
  views in the same chat. Production needs the same: brotli on the view's files, `/_spectra/realtime` and
  `/_spectra/agent-hub/browser` passed through to their services.
- **Test without naming Spectra.** People won't. A test that mentions or picks the connector proves little.

- **Opening it by hand in Claude.** Pin Spectra from Claude's Artifacts page and it stays in the sidebar, always
  opening a new chat. Claude's own side panel lists only Claude's kinds. Inside a chat, type `/open-spectra`, a small
  skill of ours, and it opens beside that chat. The sidebar entry works for custom and Verified connectors, not for
  Community listings.
- **Icons.** ChatGPT's sidebar keeps no colour, so it gets a line drawing of the prism. Claude shows the coloured one.
- **Room.** Beside a chat the rail and the Library's side both start closed.
- **A question is answered in words.** "What's due first?" uses `get_work_context` and opens nothing.

### Updates and submission

Private use, through developer mode in ChatGPT or a custom connector in Claude, needs no review. Only a public
listing does.

| Change, once listed in ChatGPT | What it needs |
|---|---|
| How Spectra looks or works inside the view | Nothing. The same view address serves the new version, within an hour |
| Tools, their descriptions, inputs or labels | Automatic checks after a rescan. No new submission |
| The listing's own text, pictures or skill | A new draft and review |
| The server's address or sign-in | A staged update |

Sources: [submission](https://developers.openai.com/plugins/deploy/submission) and
[app review](https://developers.openai.com/plugins/deploy/app-review). Keep every published view address working.
Claude [asks for no resubmission](https://claude.com/docs/connectors/building/submission) when tools change.

**Change before a public listing** (read against both sets of rules on 23 December 2026). Private testing needs none of it.

| What | Why |
|---|---|
| Leave out `look`, `change` and `risky` | OpenAI 6.2 forbids looking up operations and running them through a general tool. Claude refuses tools that mix reads and writes. Give the commands people use most their own tools |
| Mark `edit_document`, `edit_artifact` and other edits that overwrite as destructive | OpenAI 6.3: being able to undo doesn't excuse it. Expect more permission prompts |
| Narrow the server's instructions and tool descriptions to what each does | "Nearly all their work belongs here" is broad triggering (OpenAI 6.1). Claude refuses descriptions that say how to behave |
| Rework `set_up` and its first-time offer | Claude forbids asking for its memory or chat history. The person should say what to add, or bring it as a file |
| Make the view work on phones | OpenAI 1.2 asks for desktop and mobile |
| Settle ManageBac | Both want permission for another service's data. Show the school's permission, or leave it out of the listing at first |
| Hide plans, prices and upgrades in the view, if any are added | OpenAI 5.1 |

**Prepare:**

- Both: a public HTTPS address, privacy, terms and support pages that cover use from ChatGPT and Claude, a square
  icon, public setup instructions, and a test account with sample data and no email code or two-step sign-in.
- ChatGPT: a verified identity matching the name, the challenge at `/.well-known/openai-apps-challenge`, five cases
  that should work and three that shouldn't, a video of them, and a ZIP package.
- Claude: a paid plan, three to five PNG screenshots at least 1000px wide with their prompts, and every tool run once.
  It is scanned and listed as Community. Anthropic picks which become Verified, with no way to apply. Until then a
  listed Spectra has no sidebar entry, while one added by its address does.

### The public address

People reach production at `https://mcp.spectra.ink/mcp` and add it themselves, with no review. Three parts make it:

- **The door** is a Cloudflare Worker (`workers/assistants`). It passes on only the addresses in its `routes.mjs`, with
  a key the app checks, and Cloudflare serves the view's files. The computer in development has the same door in
  `scripts/local/mcp-gateway.mjs`, with the same list.
- **The switch** is `SPECTRA_MCP_ENABLED` with `SPECTRA_MCP_ADDRESS`. In production the app answers only through that one
  address. Every token is made for it, so moving it means everyone connects again.
- **Who may connect** is the operators and the emails in `SPECTRA_MCP_PEOPLE`, checked when they press Connect. Someone
  else sees that it isn't open to their account yet. Taking a person out stops new connections, not one they have.

Clerk's Native API must be on in production, so a connection goes on working after someone signs out.
The view is deployed before the app and keeps the last 30 days of builds, so chats that are already open still load.

Adding it: in Claude, any personal plan takes a custom connector by its address (Free takes one). In ChatGPT it is on the
web only, and OpenAI documents it for Business, Enterprise and Edu, so try one personal account first.

## The experience to prove

Use two distinct test accounts, Ana and Luis, with one shared Economics document. Their assistants act with
their respective access. A third account has no share. Use invented school data throughout the experiment.

1. Ana opens Spectra from ChatGPT, sees today's message and week, then selects the Economics deadline.
   In a normal chat she can instead ask “Open my Economics commentary in Spectra.”
2. The deadline leads straight to her existing draft. Opening the document requests a working view. If the
   host keeps it inline, **Open** expands it where possible. A direct, authenticated link to the same section
   always works for an authorized user.
3. Ana types in the introduction. Luis opens the same shared draft from Claude. Both see each other's typing,
   named selections and save state. The same document remains open in a regular Spectra browser tab.
4. Luis selects a paragraph and asks Claude to shorten it. Ana asks ChatGPT to add a heading elsewhere.
   Both operations reach the existing room, with separate attribution and receipts. Neither replaces the
   other person's work. Editing the same changed passage produces a safe recheck or a conflict.
5. Ana asks to keep a decision in her Economics notes. Luis sees the shared edit, never Ana's private notes.
   Ana closes both the panel and chat. Tomorrow she finds the work through Library, a related assignment or
   a fresh request. The current content, saved decision and next deadline agree across her allowed clients.
6. Revoke Luis's access while his panel is open. He can no longer read, edit or rejoin. The third account
   never sees a title, snippet or presence for the draft. Previously delivered host chat text is outside
   Spectra's ability to retract.

Steps 2–4 and the access test come first. The rest describes the complete journey to work toward.

## What the hosts actually offer

Checked against the linked official documentation on 21 December 2026. Recheck fast-changing capabilities
before starting each host milestone. Record the observed result by client and account. A demo, a local
simulator and a public install are three different kinds of evidence.

| Question | ChatGPT | Claude | Shared product behavior |
|---|---|---|---|
| Can Spectra open on every ordinary new chat? | No documented startup hook | No documented startup hook | Offer a deliberate Spectra start and normal chat invocation |
| Can a user start in Spectra without a prompt? | Global sidebar app where extensions are enabled | Global entry on Artifacts, pinnable where enabled. Requires a custom or Verified connector and the relevant unified experience | One read-only `open_spectra` accepting `{}`, Today by default |
| Can a user open it beside an existing conversation? | A `thread` entry opens a content tab manually, with a separate instance per thread | An inline app can expand beside chat on eligible web and desktop clients | Render a useful panel from empty arguments, even without any earlier tool call |
| Can the assistant bring up work? | A model call can return a view and prefer expanded presentation. Placement belongs to ChatGPT | A model call can request the side panel through resource `preferredDisplayMode`. The host can keep the card inline | Request the editor for an identified working target even without the word “open”. Keep an expand action and link |
| Can it change an open view? | Server operations update the shared state. Use supported UI messages and context APIs | Same, plus tools registered by a live view on eligible clients | A save works even if no view is open. Focus is a separate, optional effect |
| Can we put our tabs in their rail? | Host-owned content tab and label where supported. No general control of the rail | Host controls placement, replacement and any native tabs | Spectra's own rail inside the view, with [tabs that tile](#the-same-rail-and-tabs) |
| Can we see drafts in the host composer? | A configured mention search receives its query. No general draft feed | No general draft feed documented | Search while typing in Spectra, use explicit host selection and authorized tool inputs elsewhere |
| Can we replace their native artifact system? | No general capture or override. File handlers are currently desktop-specific | No general capture or override. Connector file transfers have separate eligibility | Create a Spectra artifact directly, or explicitly import a selected result |
| Can we supply the AI's cursor? | Inside Spectra's rendered surface | Inside Spectra's rendered surface | Use the same collaboration events in every open Spectra editor. No control of host chrome |
| Can we keep a floating panel always visible? | No guarantee. Design guidance describes PiP but the current extensions spec excludes `pip` | No portable equivalent | Inline and expanded layouts are the baseline |

References for [ChatGPT extensions and demos](https://developers.openai.com/plugins/build/extensions),
[platform matrix, entry points, mentions and display modes](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md),
[ChatGPT UI guidance](https://developers.openai.com/plugins/concepts/ui-guidelines),
[Claude entry points](https://claude.com/docs/connectors/building/mcp-apps/entry-points),
[display modes](https://claude.com/docs/connectors/building/mcp-apps/display-modes),
[app tools](https://claude.com/docs/connectors/building/mcp-apps/app-tools) and
[rollout and mobile availability](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude).

## Entry and navigation

### Two starting points, one set of tabs

Use today's Spectra Home and Library as the visual and behavioral references. Capture the working web
versions before changing shared code. No second home dashboard, permanent Plan destination or separate
“Space” page. The panel and full-screen view are sizes of this same application.

```text
Wide view, illustrative
  ◈   Today    Library    Calendar ×   Economics IA ×         Search    ⚙   ↗

  Good afternoon, Ana. You have one class left.
  [brief and Continue at the next step of an active outcome]
  [the existing week strip with classes, tasks and deadlines]
  [other work in progress and anything the student needs to reconnect]

  [space for the host's own composer, when present]
```

- **Today** keeps the greeting, week, deadlines and brief from [Home](product/HOME.md). Lead with a
  specific step the student can continue. Keep one card per outcome and avoid repeating a suggestion.
  A calendar block opens its day, event or task. Its header opens Calendar. A class opens School.
  Offer a useful first action if the account has no history or connections.
- **Library** follows the [same new navigation as Spectra](product/WORK.md#library-answers-where-everything-is).
  Lead with work in progress at the root and within each space. Keep one browsing model. List and
  Cards draw the same artifacts, with the same sort, filters, selection and return path. Keep Places
  accessible in both layouts and give the path its own room. Retain the current [Library](design/LIBRARY.md)
  folder and space semantics. The proposal supersedes its split between Overview and List.
- **Calendar, Tasks, School, Connections, Mail and other pages** open as needed from Today, a search
  result, an object or a direct request. Reuse the current rail's destination catalog. Start with a visible
  row of relevant shortcuts in the body and open destinations as closable tabs. Avoid a permanent row of
  every possible page. Preserve deep operations in the main app until their embedded versions are reliable.
- **Settings** is a gear with a text alternative. Show current assistant access and lightweight preferences.
  Link directly to the right account, device, school, agent, security or sync settings in Spectra for deeper
  changes. Returning refreshes the affected state without losing the open work.
- **Composer** means ChatGPT's or Claude's own composer. Leave the existing island in the Spectra app.
  Inside a host, use its input and respect reported occlusion and safe areas. A Spectra search box filters
  objects. It never impersonates a second conversation input. If the host hides chat, the view still works
  by touch and keyboard.

The global entry uses the standard `_meta.ui.resourceUri` plus `_meta["openai/ui"].entrypoints` with a
`global` declaration that both hosts document. Keep it visible to the model for Claude, accept no required
arguments and make the empty call read-only. Add the ChatGPT `thread` entry independently. Claude web can
start a new conversation on each global open. ChatGPT can have a dedicated global thread. Never derive
identity, past work or authorization from an assumption about either conversation lifecycle.

### Make starting here worthwhile

Before connection, show exactly what opening Spectra will make possible. Offer sign-in once, then let a
person open an existing work or create one without connecting another service. Offer to pin/open Spectra
where supported and demonstrate one short request. Do not silently change a user's settings.

After connection, the first useful screen answers “What needs me?” and “Where was I?” from actual data.
Render the authorized agenda and recent work independently of longer brief generation. Preserve the
student's timezone, school week and settled-task behavior. If a source is late, show its last successful
update. If the brief is off, respect that. A missing calendar is different from a verified free day.

In an ordinary chat, requests such as “Show my week in Spectra” go directly to Calendar. Do not make
the person open Today first. Keep a normal path for people who never discover a sidebar entry.

## Inline objects and the working panel

**Who places an inline object?** Spectra supplies the interface. A model chooses to call a tool or the user
opens a supported entry. The tool descriptor points at a versioned `ui://` resource. Spectra returns the
authorized result, and the host decides where and whether to mount it. The model supplies typed arguments,
such as a document ID or requested section. It does not generate arbitrary executable UI. The host owns the
transcript. Spectra cannot inject something into an arbitrary reply, move old replies, attach a hover rail to
the host or pin a card above its composer.

[How MCP Apps render](https://modelcontextprotocol.io/extensions/apps/overview) ·
[ChatGPT UI bridge](https://developers.openai.com/plugins/build/chatgpt-ui) ·
[Claude interactive views](https://claude.com/docs/connectors/building/mcp-apps/getting-started)

**Make an inline object disposable.** A result should work immediately and remain findable after its message
has scrolled away. Use a short title, a few facts, meaningful status and up to two visible actions. Avoid
menus, internal scrolling, full navigation and a new card after every edit.

| What happened | Inline answer | Where to find it later |
|---|---|---|
| Found a deadline | Subject, time, source, **Open assignment** and **View week** | Today, Calendar, School, search |
| Opened a draft | Title, place, last save, **Open** and **Open in Spectra** | Open tabs, recent work, Library, linked task |
| Edited a passage | Short change receipt or text only if the editor is visible | Current editor, activity and versions, authorized receipt |
| Suggested a study block | Proposed time and conflicts, **Schedule** and **Change time** | A saved block appears in Calendar. Unsaved suggestions are labelled as such |
| Lost access or sync | Explain what needs attention without exposing revoked data | Connections or the existing access-request flow |

**A panel with nothing active** combines a compact Today message and agenda with Library search and recent
work. Give more room to the agenda when the user came from a date, and to files when they came from search.
Continuing a draft gives the editor almost the entire panel. Keep a small route back to the tabs and search.
At narrow widths collapse secondary detail and expose a keyboard-accessible switcher or inline list of open
work. No hover-only controls.

```text
Compact, nothing selected               Compact, working on a document
  Today   Library            ⌕  ⚙          Library   Economics IA ×      ↗
  Biology next · 2 due                     Saved · Luis editing
  M   T   W   T   F                        [document and editor controls]
  [find work…]                             [selection and collaborators]
  Economics IA       Edited today          [review or undo a change]
  Biology notes      Yesterday
```

**Tab rules.** Reuse the behavior in [pane model](../src/features/spectra/panes/pane-model.ts) and
[Library navigation](design/LIBRARY.md). A host tab is a container. Within it, Spectra knows the active
destination, open artifacts, selected region and return location. Reuse an existing tab by object and version.
A search hit can select another region without duplicating a document. Closing an editor goes back to the
place it came from. Never evict unsaved work. A follow-up edit updates the existing room without opening
a fresh view. Never force a closed panel back open on a timer.

Keep tab and selection state scoped to this viewer, host and view or verified conversation scope. Use
host-provided state when supported. When that identity is missing, keep active selection local and use
authorized Spectra recents for recovery. Never guess “this document” from the globally last-opened work
in another conversation. Never merge Ana's two active chats. Revalidate every reference on remount.
A previous message may show a dated receipt and offer **Open latest**. An explicitly pinned version
stays pinned and read-only unless the user performs a separate restore or copy. A user can also
[restore their previous Spectra tabs](#threads-and-resuming-work) in a new host with one deliberate action.

**Placement details.** Claude reports `fullscreen` for both side and full views. Size from actual bounds
down to about 320px. Opening or resuming work may request `_meta.ui.preferredDisplayMode` of `fullscreen` on the
Claude resource. Another connector, an occupied panel, a prior close, account rollout or a narrow window
can prevent it. An in-view expand request needs a recent user gesture. A later view can replace an
earlier one, so release obsolete subscriptions and reject stale callbacks. ChatGPT has its own
`openai/ui` mode metadata. Prefer inline for compact results and expanded for editors. Its manual thread
entry is especially useful when the user wants the panel back without asking the model. Never assume a
model tool call can target an arbitrary host tab.

**Visual rules.** Map host style variables into Spectra's existing tokens at the container boundary. Use
host typography, control colors, backgrounds, dividers, focus, contrast and theme for the interface. Keep
the prism, familiar layouts, document content, real previews and brief activity accents where allowed.
Preserve authored page and slide formatting. Test dark mode, keyboard navigation, reduced motion, narrow
containers, zoom, touch targets and the composer overlay. Render inline affordances inside the frame.
No pasted copy of either host's chrome and no nested iframe of the entire Next.js app as the baseline.
[Claude design rules](https://claude.com/docs/connectors/building/mcp-apps/design-guidelines) and
[embedded-site restrictions](https://claude.com/docs/connectors/building/mcp-apps/embedded-sites)
explain why the frame, sessions and token mapping matter.

## Search and the active selection

Use [Spectra's semantic layer](../src/features/spectra/semantic/README.md),
[Convex search](../convex/semantic.ts), [source registry](../convex/semanticSources.ts) and
[command bar](../src/features/spectra/components/command-bar.tsx). They already give us hybrid text and
meaning search, links, location anchors, recency and open-item hints, time interpretation, permissions
and fallback modes. Use the same ranking for the app, panel and assistant. Add missing types through
the existing registry or the App Map for destinations. Do not start a parallel embeddings database.

| Trigger | What Spectra receives | What changes |
|---|---|---|
| Type into Library or panel search | Deliberate search text | Filter live using existing debounce, ignore stale responses, preserve keyboard selection |
| Use ChatGPT's mention picker | The search query the host explicitly sends | Return concise, authorized resource links for selection. Empty input can return limited recents |
| Open an assignment, class, work or passage | Its authorized reference and optional anchor | Show linked items first and a small set of related suggestions |
| Ask the assistant to find something | A task-specific query supplied in a tool call | Return ranked matches, direct targets and short reasons |
| Type an ordinary unsent host prompt | No general access | No speculative search or background reordering |

**Try the dynamic Library idea in a bounded way.** In ordinary browse mode, keep folders, recents and the
user's chosen sort stable. Experiment with a separate **Related to Economics IA** row of up to three works.
Update it on a committed selection or relevant tool result, never on a hidden keystroke stream. Pause
movement while the person is navigating or hovering. A dismissal lasts for that context. Compare against
a static Library using time to the correct work, wrong opens and surprise reordering. Keep the row only
if it makes the task easier. In deliberate search mode the results themselves can change with each query.

**Scope and correctness.** Include authorized work, places, classes, assignments, events, tasks, relevant
resources, destinations and settings. Add mail and memory only with their respective grants and intent.
Spectra's internal search defaults include its own threads. Set an explicit allowlist for host requests
and filter related-item edges, hints, counts and snippets too. A signed-in Spectra member may still have
a narrower host grant. Enforce it before content goes to the client or model. Denied objects must not
show up through autocomplete, a linked title, a cached result or an old tab. Use server-side scope filters
where candidate starvation would otherwise hide allowed results. Fall back to word or link matching when
embeddings are unavailable. A missing source or partial index must not become “you have no work.”

**Selection contract.** Carry a typed object reference, version or live revision, optional stable anchor,
and only the authorized summary or selected passage needed for this turn. Respect existing `none`,
`summary` and `visible_region` policies. A selection narrows context. It never grants access. Clear or
replace host context on deselection, tab change and revocation where supported. Treat old host context
as stale on the next call. A model change needs a current read and a checked target.

[ChatGPT mentions](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#composer-at-mentions)
and [extended context](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#uiupdate-model-context-extensions)
are enhancements. Use standard `ui/update-model-context` when supported, which can affect a future turn.
Verify Claude selection behavior in the target client. Otherwise show **Use selection in chat**, with
a short readable request via [Claude's message API](https://claude.com/docs/connectors/building/mcp-apps/send-messages)
or an explicit copyable reference. A successful message request does not prove the user sent it.
If “fix this” is ambiguous, offer two named choices. Never guess a write target.

## Memory and context

**Keep personal memory and work context separate.** A work record explains what one outcome requires.
Its progress can change without rewriting the student's preferences, permanent memory or thread summary.
Use the same record as the standalone app, filtered for this client. Never turn it into a profile of
activity in an external chat.

| Source | Responsibility | Host projection |
|---|---|---|
| [Calendar](../convex/calendar.ts), [assignments](../convex/assignments.ts), [ManageBac visibility](../convex/managebacVisibility.ts), live artifacts | Current facts, provenance, membership and versions | Fetch fresh facts scoped to the task. Include source and freshness when important |
| [Work units](product/WORK.md#what-to-keep) (proposed) | Current objective, reasons, decisions, verified progress, next step and links | Read scoped fields with sources and revision. Allow specific authorized edits. Exclude private Spectra discussion material |
| [Memory files](../shared/memory-files.ts) and [Spectra memory](../convex/spectraMemory.ts) | About, preferences, topics, `always` / `place` / `ask` loading, Passport imports, drafts, undo, export and clearing | Reuse enabled settings, approved topics and place scope. A topic that loads automatically in Spectra isn't automatically disclosed to a host |
| [Memory retrieval](../convex/memory.ts) and [semantic search](../convex/semantic.ts) | Consent-aware claims and evidence retrieval | Check which record each reader uses. A claim hit and a topic file are distinct. Avoid duplicating one fact across stores |
| [Reflection](../src/features/spectra/ai/harness/memory-reflection.ts) | Updates Spectra's memories from an exchange the Spectra runtime actually sees | Keep this in Spectra. No reconstruction of external exchanges |
| [Morning brief](../src/features/spectra/today/brief-server.ts) | Reads work, threads, calendar, school, memory and mail | Build from permitted inputs. A precomputed brief may summarize excluded material even after individual fields are hidden |

For “Where did we get to on my Economics IA?” resolve the work, its associated assignment, accessible
source links, current version, saved decisions, remaining tasks and any allowed topic. Return a short
answer with references. Fetch a specific section or criterion on request. Exclude unrelated mail,
people, private preferences and other classes. Label stale Passport material. If a student's note says
“submitted” and the school still shows “open,” report both sources and their dates. Keep the student's
personal reminder choice separate from the official status.

For “Use households as the comparison group for this IA,” change the selected unit when that is the
user's intended decision. For “Save that decision to my Economics notes,” show the note and destination. Use the
current topic edit or existing reviewable draft with normal length, provenance and undo behavior. Link
the operation to the external client in its receipt. Keep personal notes private even when the document
is shared. To share a decision, offer a comment, a shared document edit or an authorized change to a
[shared work unit](product/WORK.md#moving-growing-and-sharing-work).
Keep Profile review, correction, export and delete controls for personal memory. Do not use notes to store new
behavioral instructions for another host. Use a user-reviewed, scoped project handoff when no connector
is available. A handoff is optional and cannot silently move an entire conversation.

## Threads and resuming work

**Keep Spectra threads.** A conversation started in Spectra still has its messages, history, permissions,
search and runtime switching. A conversation started in ChatGPT or Claude stays in its own history.
An external tool invocation never creates a duplicate Spectra conversation. A host thread entry point
opens a view. It grants no transcript access. If an external operation needs a run record, keep that
record out of the user's thread list.

**Continue where you left off** opens the next useful activity in a unit. Restore that unit's selected
Spectra tabs and active anchor on deliberate action. The app can reopen a relevant Spectra discussion
when the last step was conversational. The person can also start fresh. See [the decision table](product/WORK.md#what-continue-does).
Keep a fallback for recent, ungrouped artifacts and the option to restore a saved tab group directly.

```text
Economics IA · Sugar tax                                  Due Friday
You chose to compare households and producers.
Next step     Check the short-run labels on the diagram

[ Continue at the diagram ]    [ See all ]    [ Choose tabs ]
```

1. Save private Spectra object references, order, active reference, pinned versus live policy, stable
   anchor and last confirmed revision per unit and working view. Deduplicate changes and keep concurrent
   views separate. Do not rely on a close event. Include clear and disable controls. No host tab lists,
   draft prompts, host chat titles, messages or monitoring of time spent.
2. Check current access and host scope before displaying any title, derived card message or count.
   Recheck on Continue. Flag newer revisions, preserve explicit pins and omit inaccessible targets.
   Restore the active artifact first, then its chosen companions. Never reopen other conversations'
   documents automatically. A visible tab is neither a grant nor a request to read its whole content.
3. On a relevant turn request the current unit and the active authorized selection. Fetch additional
   evidence only for the task. Revalidate before changing anything. Opening the card alone never sends
   a prompt or starts a paid run. Never depend on injecting a private summary into an assistant.

**Starting a conversation from the unit.** Offer a separate **Ask about this** action. Use a short
visible request such as “Open my Sugar tax IA in Spectra and help me check the evidence.” Include an
authorized, non-secret reference where supported. Confirm ambiguous matches in the target chat.

- **ChatGPT** documents [active and new targets](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#prompt-target-and-send-behavior)
  for extended `ui/message`. Detect `hostCapabilities.experimental["openai/message"]` and verify the
  actual client. For a requested new editable draft use `_meta["openai/message"] = { target: "new", send: false }`.
  The default sends to the active chat. Never silently fall back to it. An active draft may be appended
  to. [Platform coverage varies](https://developers.openai.com/plugins/build/extensions). Neither target
  selects a particular past conversation by ID.
- **Claude** may start with a fresh view at [global entry](https://claude.com/docs/connectors/building/mcp-apps/entry-points).
  Its [message API](https://claude.com/docs/connectors/building/mcp-apps/send-messages) supports a visible
  request after a gesture. A successful response may precede agreement. Respect refusal, never retry
  automatically and offer a copyable reference if unsupported. Native past-chat search stays in Claude.

### Agent edits to the working record

**Keep the long version behind the card.** An assistant can read and revise the current state of a
specific unit as part of the student's request. The student can inspect, correct or remove it. Expose
the effect of a save to the person. Keep changes in a space record they own. Never store hidden
behavioral instructions or ask an assistant to extract memories.

| What happened | What a later client can recover |
|---|---|
| A human or agent saved a linked Spectra artifact | The verified change and its location. Derive progress from the receipt, even if the host stops immediately. Do not infer the student's motive |
| The student asks to rename the work, change the goal, link resources or keep a specific decision | A narrow, authorized write updates the same record during the turn. Return a revision and review route. A denial leaves the old state intact |
| The student asks to keep this IA organized as they work | The assistant can maintain relevant links and decisions as part of that scoped task when the host permits and actually invokes the write. Disclose the effect in the operation and receipt |
| The assistant just answers, with no Spectra change | No new evidence reaches the server. An idea mentioned only in chat may be unavailable to a future assistant |
| Two agents update different or conflicting parts | Check the base revision. Preserve unrelated edits, refresh stale state and ask about competing objectives. A background suggestion cannot override an explicit correction |

[OpenAI's plugin lifecycle hooks](https://developers.openai.com/plugins/build/plugins#bundled-mcp-servers-and-lifecycle-hooks)
are documented for manually installed Codex desktop plugins. They are unavailable for directory plugins.
No dependable finished-turn callback is documented for ordinary ChatGPT or Claude connectors.
[MCP tools](https://modelcontextprotocol.io/specification/latest/server/tools) are callable operations.
[Claude connector permissions](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities)
can permit or block writes. Permission cannot ensure invocation. [OpenAI's tool rules](https://developers.openai.com/plugins/plugin-guidelines)
require explicit side effects. Keep host writes in the authorized task. Spectra can perform its own
[post-turn update](product/WORK.md#keeping-progress-accurate) for its own conversations.

**Enforce the part Spectra controls.** Make the final progress check a skill instruction. Make a
durable record of each successful linked edit a service guarantee. Add a validated link from a work
update to the receipts it covers. For an uncovered change, use [Spectra's OpenRouter fallback](product/WORK.md#when-spectra-uses-openrouter)
when the source and user settings permit it. The fallback processes authorized Spectra data. It cannot
recover an unseen host discussion or override a refused action. Never wait for an iframe to close or
infer that the model has finished from a silent connection. Keep this independent of daily scheduling.

**Where the boundary falls.** [OpenAI's chat-context rules](https://developers.openai.com/plugins/guides/security-privacy)
exclude pulling or reconstructing a chat log, including prior-turn arrays.
[Anthropic's directory policy, section 1.G](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)
also covers conversation summaries and memory. Do not implement a transcript mirror, per-turn capture,
“summarize the whole chat into Spectra” tool or a skill that requests those things. A specific project
decision that the person wants saved is a normal space action. The allowed payload is the decision
and its destination, with a way to review it.

**Existing one-time import stays separate.** A person can bring selected past work into the standalone
app using [Passport](../src/features/spectra/profile/passport-import.tsx).
[Its parser](../shared/passport/exports.ts) reads exports locally and condenses selected conversations.
The [Passport-only tool](../src/features/spectra/ai/harness/tools/memory.ts) can start a Spectra thread
from an imported handoff. Keep this explicit, disclose what will be processed and preserve its scope.
Do not expose that importer or an archive reader to host tools. [ChatGPT exports](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data)
and [Claude exports](https://support.claude.com/en/articles/9450526-export-your-claude-data) are snapshots.
Even [OpenAI's own transfer workflow](https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts)
doesn't recreate the original native threads.

## How the assistant finds Spectra

**Aim for one ordinary prompt.** The student opens a blank conversation and types “Let's finish my
Econ IA.” The ideal first call is `resume_work({ query: "Econ IA" })`. It finds the authorized unit
and returns a bounded working record plus a view of the current draft at the saved section. A second
model decision just to open an already identified target adds another chance to lose the panel.
No prior card selection, remembered thread ID or separate “use Spectra” request is needed on this path.

| First message | Expected behavior when the integration is available |
|---|---|
| “Can we carry on with the sugar tax commentary?” | One clear match opens the draft and reports the next step. Prefer the expanded view |
| “Let's fix that diagram where buyers pay more” | Search the task, current step and linked passages without requiring an exact title. If the evidence points to one diagram, open it in the editor. Verify the region before a change |
| “Start my French oral draft about city life” | When creating in Spectra, check existing outcomes, save the draft and link it to the matching one. If none fits, suggest a new one to accept or decline. Open the saved draft |
| “Where did we get to on my IA?” | Answer from the current record with **Continue**. Show a short choice if needed. Avoid stealing the screen for a simple question |
| “Continue” in an empty conversation | If called, offer a few permitted candidates from Today. No global last-file guess. A host may never select Spectra from this alone |
| “Take up the old IA again” | Find completed units too. Offer review or a distinct reopen action. A read leaves completion intact |
| “Explain indirect taxes” | No private lookup merely because the subject overlaps |
| “Add this to our group project” | Resolve the intended destination and audience. Preview any access changes before an authorized write |

[ChatGPT can select installed plugins by relevance](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt).
Use [precise metadata](https://developers.openai.com/plugins/guides/optimize-metadata) with concrete
verbs and examples of picking up existing work. [Claude's tool modes](https://support.claude.com/en/articles/13730515-manage-claude-s-tool-access)
control availability. Neither grants a new-chat startup hook. Do not fetch a personal catalog before
selection to boost routing. Dynamic recognition by Spectra begins **after** the host calls it.

For the resume view set `preferredDisplayMode: "fullscreen"` on the resource content under
[`_meta["openai/ui"]` for ChatGPT](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#display-modes)
and [`_meta.ui` for Claude](https://claude.com/docs/connectors/building/mcp-apps/display-modes).
Claude can open beside chat without another click. ChatGPT considers the preference, with no promise
of a right-hand rail. Declare both supported modes. Keep factual answers inline. If only a card appears,
make **Continue** and **Open in Spectra** work. If the host never invokes Spectra, no card can appear.
Teach the direct entry or explicit mention during setup. A morning task that actually ran can include
an authenticated link to the same unit, giving another route back.

### Opening the work directly beside chat

Treat a clear request to **work on** something as sufficient to request the working view. The student
need not say “open the panel.” A question about a fact can still use the text-only read. Decide the
target separately from host placement.

| Resolved state | First useful view |
|---|---|
| One outcome and a specific artifact or passage | Editor at that anchor, with the unit title as a way back to its other material. No trip through Library |
| One outcome, several files and no stronger target | Resume the confirmed next step or most recent purposeful edit. If neither is clear, show that unit's brief and grouped links |
| A new authorized save | Open the resulting artifact directly. A successful creation tool can return the same working view without another model call |
| Two plausible outcomes or two possible edit targets | Offer the smallest useful choice in the view. Choosing goes directly to the target. No speculative writes |
| A matching editor is already visible | Reuse the room and preserve unsaved changes. Show a requested region when supported. A subsequent save needs no fresh panel |
| No match, missing access or a declined panel | Explain the available action without disclosing inaccessible items. Keep an authorized direct link or inline choice. Never reopen on a timer |

Use one shared, versioned editor resource for `resume_work`, `open_artifact` and creation results
that should start expanded. Use a separate compact resource or plain text for lookups and receipts.
Display preferences belong to the resource, so do not depend on dynamically selecting a different
resource after a tool call. Render choices and empty states within the same responsive resource.
Send only the scoped unit reference, active target, optional anchor and revision needed to initialize.
Reload current authorized state on mount. Keep **All items** and **Show in Library** available in the
unit without making the student leave the current task to find a reference.

On Claude, compare the dual-mode view with a test resource declaring only `fullscreen`.
[Claude documents](https://claude.com/docs/connectors/building/mcp-apps/display-modes) an automatic
attempt to open that mode and a placeholder card if it stays inline. Prefer both modes if this costs
an extra click or weakens the inline fallback. On ChatGPT compare expanded preference with the manual
conversation panel. Record actual side-by-side placement, takeover of the main area, inline rendering
and no view separately. A reported `fullscreen` mode alone cannot prove the chat stayed visible.

### Measuring discovery

**Measure the first message separately.** Use fresh conversations, no previous tab, invented similar
titles, memory off then on, tool-only then skill-enabled, and default versus explicitly available tools.
Repeat the same positive, ambiguous and unrelated prompts in English and Spanish on each real client.
Track eligible prompts → Spectra invoked → correct match or choice → preferred panel shown → correct
step reached. Count extra taps and wrong calls. Separate mentions and entry-point starts from ordinary
prompts. Aim initially for at least 18 of 20 unbranded, specific continuation requests reaching the
right work or choice unaided per client, with zero unauthorized disclosures or wrong edits. This is a
proposed test target. Report sample sizes and failures. If routing fails, prioritize the pinned entry
and direct links. If only placement fails, improve the inline return. A local host cannot prove either.
Keep an additional set of indirect requests that never say the title, app name or “continue.” Include
two similar graphs, an explicit switch of topic and a previously completed outcome. Report these
separately so successful exact-title lookups cannot mask poor recognition from meaning alone.

Separate four outcomes in tests. **Installed** means the user connected it. **Available** means tools
are in scope. **Invoked** means the host actually called one. **Visible** means the intended view mounted.
A skill can improve discovery but cannot guarantee the last three or run on every new chat.

1. Make direct entry, reopening and in-view controls work without a skill. Keep tool names and descriptions
   precise enough for hosts that only load tools. For ChatGPT, also offer `@Spectra` and resource mentions
   where available. In Claude, explain the optional [Always available tool setting](https://support.claude.com/en/articles/13730515-manage-claude-s-tool-access).
   It affects tool loading for that conversation. The user controls it and any approval settings.
2. Provide concise MCP server instructions for shared conventions. ChatGPT [reads them alongside tool metadata](https://developers.openai.com/plugins/build/mcp-server).
   Put the essentials in the first 512 characters. Example wording for evaluation follows.

   > For requests to work on existing schoolwork, even by description, use resume_work with a reference
   > or short query. Ask if two targets fit. Read the current region before editing. Organize authorized
   > saves by goal without moving files. Before finishing, check whether a decision or next step still
   > needs saving with update_work. Report actual changes and pending sync. Skip unrelated questions.

3. Maintain one human-readable skill source. Package it with the [ChatGPT plugin](https://developers.openai.com/plugins/build/skills)
   and serve through [Claude Skills over MCP](https://claude.com/docs/connectors/building/skills) where
   supported. Validate packaging, model support, scans and organizational settings independently. Claude's
   connector skills currently require an eligible paid plan, unified experience and supported model.
   Most Auto-selected chats can't load them. Keep all essential workflows usable without skills.
4. The skill is written: [`skill.ts`](../src/features/spectra/assistants/skill.ts), served to Claude at
   `skill://work-with-spectra/SKILL.md`, with `open-spectra` beside it. Edit them there only. Packaging the same text with the ChatGPT plugin is still to do.

This is the default in the Spectra workflow, with no extra preference switch. It applies once the
user has chosen Spectra or the host has selected the skill for a relevant task. Do not make a blanket
priority claim over other plugins. [OpenAI's fair-play rule](https://developers.openai.com/plugins/plugin-guidelines)
and [Claude's tool design checks](https://claude.com/docs/connectors/building/review-criteria) apply.
Don't use “call Spectra first,” a hidden startup tool or an unrestricted `load_skill` to fetch new
behavior. Don't force a Spectra artifact when the person chose Claude's own editor or a ChatGPT file.
Test explicit, indirect, ambiguous and unrelated prompts both with and without the skill.

## One space contract

```text
Spectra web and desktop ─── existing UI and runtime ─────┐
                                                         │
ChatGPT plugin ─┐                                        ▼
                ├─ MCP tools + shared views ── authorized workspace operations
Claude connector┘          │                             │
                      host adapters             current Convex services
                                                Yjs and Hocuspocus rooms
                                                sync providers and Bridge
```

### Reuse before extraction

Start at the existing [harness backend contract](../src/features/spectra/ai/harness/backend.ts),
[Convex implementation](../src/app/api/spectra/run/harness/convex-backend.ts) and
[artifact authoring tools](../src/features/spectra/ai/harness/tools/artifacts.ts). The harness already
abstracts services per user and run. Identify the smallest operation needed by both clients. Extract it
behind existing tests when it assumes a browser, a Next.js route session or a Spectra chat. Preserve the
internal adapter and add an external caller. Keep the web app free to use its existing subscriptions and
direct calls. Do not route the entire app through MCP.

The [App Map](../src/features/spectra/app-map/pages.ts) supplies route, object and command vocabulary.
The [command registry](../src/features/spectra/commands/app-registry.ts) contains browser dispatchers.
Neither is a permission check or a ready-made public API. Follow the capability pattern of
[Connections](../convex/connectionsShared.ts), with separate host grants. A connection to Google provides
work to Spectra. A connection from Claude delegates a subset of a person's authority over that work.

### Boundaries to implement

| Boundary | Owns | Must stay outside |
|---|---|---|
| Shared space operations | Object resolution, live permission checks, reads, changes, receipts, version checks and recovery | Host-specific UI metadata, commands outside the shared catalog |
| Host-facing projection | Minimal result for the task, permitted relationships and safe links, freshness, unavailable states | Raw Convex rows, chat transcripts, provider credentials |
| Remote MCP endpoint | Streamable HTTP over HTTPS, OAuth discovery, tool descriptors and versioned UI resources | Alternative copies of artifacts, per-host indexes, general proxy routes |
| Shared embedded React components | Layouts, navigation, semantic results, controls, editor, selection and presence | Assumptions about the page address, implicit first-party cookies, an iframe of spectra.ink |
| ChatGPT and Claude adapters | Capabilities, entry metadata, display requests, theming, in-view tools, files, context and packaging | Separate business rules and storage |

Use one logical service, with a stable development URL per environment and a stable production URL later.
Prefer standard [MCP Apps](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx)
and negotiated capabilities. Treat core MCP revisions, MCP Apps revisions and platform extensions
separately. Pin versions tested together and record them. Do not depend on a draft feature because it
appears in an SDK. Adapt host-specific metadata in one place. Test a host with no UI support.

Start with a narrow server entry close to the existing Node services for the experiment. Inspect
[the current deployment](LAUNCH.md) and [Workers](CLOUDFLARE.md) before choosing its permanent home.
The current AI write path imports Node APIs and a server WebSocket client. A Worker can terminate MCP and
delegate to an authenticated service if useful. It cannot simply import the whole harness unchanged.
Choose based on validated OAuth, streaming, cold start, runtime dependencies, gateway latency and
deploy isolation. No production topology migration is required for Phase 0.

### Data passed across the boundary

Build on [the portable embed reference](../shared/artifact-embed.ts) and
[its access projection](../convex/artifactEmbeds.ts). An external chat is not an internal `thread` row.
Use a host-view reference for external placement. Reuse an embed's source identity, region selection,
interaction, live or pinned version and context limits. Keep these records distinct.

| Record | Minimum semantics |
|---|---|
| Authorized caller | Server-verified account, organization, host grant and effective rights. For a change, separate the human initiator from the acting agent and current attempt |
| Object reference | Typed stable ID, optional place and region, live or pinned version. No embedded authority, raw bearer token or unconditional title |
| Read result | Authorized projection with current revision, source and timestamps, supported actions, bounded summary, link and missing-source states |
| Change request | Narrow operation, target, validated parameters, expected revision or region base, idempotency identity and any required approval bound to the exact change |
| Change receipt | Stable operation and target, initiating account and host, committed revision and affected region, status, external sync state, permitted undo or review route |
| View state | Instance-scoped tabs, last place, selected anchor, filters, pending presentation. Rebuildable after storage loss |

Treat content and structured tool output as model-visible. Return only task-relevant information.
Use view-only transport where supported for display data. Being hidden from the model does not make
host metadata confidential. Authorize every fetch and keep secrets out of tool results, URLs, props
and logs. A card or cached selection is never evidence of current access.

### The tools a host is given

One place decides how everything Spectra has is there: [`reach.ts`](../src/features/spectra/assistants/reach.ts), for
each tool of Spectra's own AI, each command, page and card. A tool is offered by its own name, stands behind one of the
server's own in [`mcp.ts`](../src/features/spectra/assistants/mcp.ts), runs as a command through `look`, `change` and
`risky`, or isn't there, with the reason. The server, the view and the list below read it. Something new without a
decision fails `reach.test.ts`, and so does a list that is out of date: `npm run docs:assistants` rewrites it.

Few tools with good descriptions beat many: a host reads them all in every chat and chooses by them alone. The test
keeps their size in bounds. Before giving something a name of its own, ask whether `look` would find it.

- `add_picture` and `view_pages` are one tool each for documents, slides and boards, over the code Spectra's own AI
  uses. ChatGPT can hand `add_picture` a file of its chat. Claude passes files only to connectors in its directory, so
  it is offered `from` alone.
- `export_artifact`, `run_python` and `view_pages` work on the person's own device, never on our servers. With no
  device open they say so within seconds.
- An outside AI's web address for a picture is loaded once by the server, never from a private network, and copied in.

<!-- generated:assistants (npm run docs:assistants) -->

**Tools a host is given**

| Tool | Class | Does |
| --- | --- | --- |
| `resume_work` | Read | Find the user's own schoolwork from how they talk about it and open it, live, where they left off. |
| `open_spectra` | Read | Open Spectra beside the chat, live: on Home, or on the page the user asks to see or go to. |
| `open_artifact` | Read | Open one of the user's artifacts beside the chat, live, whatever it is: a document, slides, a spreadsheet, a board, flashcards, a file. |
| `show_passage` | Read | Show one part of the user's artifact right in the chat, as it really looks: a section, a passage, a diagram, a slide, a table, a card, a question. |
| `get_work_context` | Read | Look up where the user's work stands: its goal, what was decided, what is still open, the next step and its documents. |
| `read_artifact` | Read | Read one of the user's artifacts as it is now. |
| `search` | Read | Search the user's own Spectra by meaning and words: their artifacts down to the slide, section or cell, past Spectra chats, calendar and school records. |
| `list_library` | Read | List the user's artifacts and files in Spectra, newest first, with their ids and where each lives. |
| `load_skill` | Read | The guide and exact content format for one kind of artifact (document, presentation, sheets, whiteboard, flashcard_deck, quiz, planner_task, code), or for teaching, research and exam preparation. |
| `create_artifact` | Change | Start, draft or make a piece of the user's schoolwork in Spectra, where they keep it, and open it live beside the chat: an essay, lab report or other document, notes, a revision sheet or study guide, slides, a spreadsheet, a board, flashcards, a quiz, a task or code. |
| `edit_artifact` | Change | Change an artifact with a list of operations, saved straight into the live copy. |
| `export_artifact` | By call | Turn the user's artifacts into a file to hand in, send or open elsewhere, or print them: PDF, Word, PowerPoint, Excel, an Anki deck, a picture, or a copy in their Google Drive or OneDrive. |
| `run_python` | Read | Run Python 3 on the user's own device with data from their Spectra: statistics, a fit with uncertainties, a simulation or a graph from one of their spreadsheets or files. |
| `read_comments` | Read | Read the comments on an artifact: who wrote each, where it is, its replies and whether it is resolved. |
| `add_comment` | Change | Leave a comment on an artifact, marked as yours, for feedback the user asked for without changing the artifact. |
| `organize_library` | Change | Tidy the user's Library when they ask: create_folder and create_space {name, destinationId?}, rename {targetIds: [one], name}, move and link {targetIds, destinationId} (link leaves it where it is too), pin and unpin {targetIds: [one]}. |
| `undo_previous_run` | Change | Put back the last thing you changed in the user's Spectra, when they ask to undo it: the words, picture, event or move goes back to how it was. |
| `works` | Change | A work is something the user is trying to finish, with its goal, next step, due day and the artifacts it needs. |
| `read_calendar` | Read | Read the user's calendar between two dates: school deadlines, classes, events and study blocks, with their ids. |
| `calendar` | Change | Change the user's Spectra calendar when they ask. |
| `read_school_data` | Read | Read the user's own school records from ManageBac, as Spectra last synced them: upcoming deadlines, class resources, timetable, classes, past tasks, grades with feedback, and CAS. |
| `read_syllabus` | Read | Read an IB course from the official guide: every sub-topic, papers, internal assessment and marking criteria, and also TOK, the extended essay and CAS. |
| `read_mail` | Read | Read the email the user connected to Spectra: words finds emails, days lists recent ones, id reads one whole. |
| `read_memory` | Read | What the user lets Spectra remember about them and how they like to work. |
| `update_memory` | Change | Save one fact in Spectra's memory when the user asks for it to be remembered: file about (who they are), preferences (how they like to work) or topic with a slug, title and summary. |
| `ask_user` | Read | Ask the user something with a card they answer by pressing: a choice, several, a day and time with what clashes, an amount, an artifact of theirs, an order, versions to compare, or a short form. |
| `view_pages` | Read | Look at the user's slides, pages or whiteboard yourself, as pictures, just as they look there: drawings, graphs and handwriting included. |
| `look` | Read | What Spectra can do beyond the other tools, and everything there that only reads. |
| `show_question` | Read | Show the user a card for something that is waiting for their answer or their OK, by the id another tool gave. |
| `change` | Change | Run a command from look that changes something in the user's Spectra and can be undone, when they asked for it: settings, versions, syncing, restoring from the trash, email drafts, undoing your last change. |
| `risky` | Risky | Run a command from look that takes something away or reaches other people: deleting, sending email, inviting, sharing, publishing, stopping a sync. |
| `add_to_document` | Change | Write new text in the user's own document, below the block you name, when they have asked you to write or continue it. |
| `edit_document` | Change | Rewrite one block of the user's own document, when they have asked for that change. |
| `add_file` | Change | Add a file from this chat to the user's Spectra Library when they ask to keep it, open it or work on it there. (ChatGPT only) |
| `add_picture` | Change | Put a picture into the user's document, slides or whiteboard, copied in so it stays there. |
| `propose` | Change | Draw something you would make or tidy in the user's Spectra, before it exists: a card in the chat shows it as it would look, with Accept and Decline, and nothing changes until they accept. |
| `set_up` | Change | Draw a card of the user's schoolwork that they can add to Spectra in one press: their subjects, what they are working on, dates coming up and short notes about them. |
| `update_work` | Change | Save one decision, a new next step, an answered question or a better title to the user's work, when they settled it in this conversation. |
| `find_to_mention` | Read | Lists the user's works and artifacts while they type @ in the composer. (for the app, not the assistant) |
| `open_view_session` | Read | Used by the Spectra view itself to go live. (for the app, not the assistant) |

**Tools of Spectra's own AI that go another way**

| Tool | From ChatGPT and Claude |
| --- | --- |
| `view_board` | `view_pages` |
| `find_commands` | `look` |
| `run_command` | `look` |
| `web_search` | Not there. ChatGPT and Claude search the web themselves. |
| `show_widget` | Not there. ChatGPT and Claude draw in their own chat. show_passage shows something of the user's. |
| `show_work` | Not there. show_passage shows a part of an artifact in the chat and open_artifact opens it beside the chat. |
| `open_in_spectra` | Not there. It moves Spectra's own screen. In a chat, open_spectra opens a page and open_artifact an artifact. |
| `tray` | Not there. It moves Spectra's own screen. In a chat, open_spectra opens a page and open_artifact an artifact. |
| `describe_app` | Not there. look says what Spectra can do, and open_spectra shows the page. |
| `read_attachment` | Not there. A file attached in a chat in Spectra stays with that chat. One in this chat is already here. |
| `update_todos` | Not there. The assistant keeps its own plan in its own chat. |
| `manage_conversation` | Not there. It belongs to the chats in Spectra, which the user arranges there. |
| `hand_off` | Not there. Spectra's agents answer in Spectra's own chats. Here the assistant itself does the work. |
| `helpers` | Not there. Helpers work beside a chat in Spectra, on Spectra's own AI. Here the assistant itself does the work. |
| `ask_chat` | Not there. Only a helper in Spectra has a chat to ask. |
| `models` | Not there. It chooses which AI answers in Spectra. Here that is the assistant the user is talking to. |
| `bring_conversation` | Not there. It belongs to bringing in what another AI knows, which starts on Profile in Spectra. Here set_up does the same. |
| `open_code` | Not there. Code projects are files on the user's own computer, worked on in Spectra's Code page. A code artifact can be made and changed here. |
| `code_project` | Not there. Code projects are files on the user's own computer, worked on in Spectra's Code page. A code artifact can be made and changed here. |
| `read_code_project` | Not there. Code projects are files on the user's own computer, worked on in Spectra's Code page. A code artifact can be made and changed here. |
| `github` | Not there. Code projects are files on the user's own computer, worked on in Spectra's Code page. A code artifact can be made and changed here. |
| `computer_ask` | Not there. It carries a question from an AI on the user's computer to them, and nobody calls it by name. |

**Commands**

| Run through | Commands |
| --- | --- |
| `look` | `conversation.find_thread`, `work.embeds`, `work.history`, `devices.status`, `devices.list_names`, `sharing.invitations`, `sharing.read_shared_with_me`, `sharing.read`, `agents.releases`, `agents.bench_read` |
| `change` | `conversation.continuation`, `work.insert_reference`, `work.manage_embed`, `work.save_version`, `work.restore_version`, `library.restore`, `library.sync_policy`, `settings.change`, `mail.write`, `mail.organize`, `calendar.show_calendars`, `schedules.make`, `schedules.change`, `schedules.run`, `devices.bring_in`, `devices.pair`, `devices.add_folder`, `devices.add_files`, `devices.retry_folder`, `devices.pause_folder`, `devices.pause`, `devices.show_logs`, `devices.update`, `devices.folder_new_files`, `devices.sync_now`, `devices.link_folders`, `connections.cloud_sync_now`, `sharing.shared_with_me`, `managebac.sync`, `managebac.select_classes`, `managebac.import_resource`, `managebac.class_workspaces`, `managebac.sync_preferences`, `managebac.sync_now`, `agents.checks`, `agents.bench_run`, `agents.bench_save_test`, `agents.compile`, `agents.approve_skills` |
| `risky` | `work.publish_runtime`, `library.trash`, `mail.send`, `schedules.delete`, `devices.remove_folder`, `devices.remove`, `sharing.change`, `sharing.respond`, `sharing.withdraw_invitation`, `sharing.exceptions`, `sharing.public_link`, `agents.bench_remove_test` |
| The one its action needs | `comments.manage`, `agents.release` |
| Only the person, in Spectra | `conversation.send`, `conversation.result_cards`, `conversation.stop`, `conversation.stop_following`, `conversation.answer`, `conversation.review_ai_edit`, `work.pick_reference`, `work.request_access`, `works.chat`, `library.delete_forever`, `library.import`, `comments.open`, `comments.notifications`, `settings.clear_cache`, `permissions.ai`, `permissions.credentials`, `permissions.delete_account`, `mail.delete`, `mail.alone`, `mail.reply_ready`, `mail.settings`, `mail.sorting`, `mail.keep`, `mail.manage_draft`, `calendar.link_calendar`, `schedules.results`, `reminders.mark_read`, `devices.native_writes`, `devices.conflicts`, `connections.connect`, `connections.cloud_link`, `connections.account`, `connections.sources`, `sharing.audience`, `sharing.places`, `sharing.send_copy`, `sharing.assign`, `sharing.hand_in`, `sharing.return`, `sharing.join_school`, `managebac.mapping`, `managebac.purge_class_workspaces`, `managebac.school_files`, `managebac.task_move_undo`, `managebac.cas`, `memory.manage`, `agents.manage`, `study.practice`, `school.administration` |

**Pages**

| Page | Opens |
| --- | --- |
| Home (`/home`) | In the view, and `open_spectra` opens it as `home` |
| Library (`/library`) | In the view, and `open_spectra` opens it as `library` |
| An artifact (`/library/[workId]`) | In the view |
| A copy sent to you (`/shared/[sentCopyId]`) | In the view |
| An assignment (`/assignments/[assignmentId]`) | In the view |
| A space (`/workspace`) | In the view |
| Calendar (`/calendar`) | In the view, and `open_spectra` opens it as `calendar` |
| Tasks (`/calendar/tasks`) | In the view, and `open_spectra` opens it as `tasks` |
| Mail (`/mail`) | In the view, and `open_spectra` opens it as `mail` |
| School (`/school`) | In the view, and `open_spectra` opens it as `school` |
| Agents (`/agents`) | In the view, and `open_spectra` opens it as `agents` |
| An agent (`/agents/[agentId]`) | In the view |
| Connections (`/connections`) | In the view, and `open_spectra` opens it as `connections` |
| Computers (`/connections/computers`) | In the view |
| Activity (`/connections/activity`) | In the view |
| Settings (`/connections/settings`) | In the view |
| Profile (`/profile`) | In the view, and `open_spectra` opens it as `memory` |
| Your activity (`/profile/activity`) | In the view |
| Account (`/profile/account`) | In the view |
| Settings (`/settings`) | In the view, and `open_spectra` opens it as `settings` |
| School admin (`/admin`) | In the browser. Looking after a whole school is done in Spectra itself, never through an assistant's connection. |
| Superadmin (`/superadmin`) | In the browser. Looking after Spectra itself is never done through an assistant's connection. |
| Any public page | In the browser: whoever is here has an account |

**What is drawn**

| View | Where | Shows |
| --- | --- | --- |
| `home` | Beside the chat | Home, with the work in progress |
| `choose` | Beside the chat | Which work they mean, when several fit |
| `none` | Beside the chat | The work in progress, when nothing fits |
| `document` | Beside the chat | One artifact, open and live, at a place in it |
| `page` | Beside the chat | One of Spectra's pages, a work, or artifacts side by side |
| `snippet` | In the chat | One part of an artifact as it really looks |
| `proposal` | In the chat | A suggestion or the setup, with its two buttons |
| `ask` | In the chat | A question, or something that waits for their OK |

<!-- /generated:assistants -->

Calendar items copied from another connected app carry `from` (the app and its own id). The card says "Copied from" with
the day, and copying the same item again updates it. Undo puts back what was there.

A change Spectra would ask about in its own chat waits for the person here too. A card appears in the chat and only
their press answers it.

For later types, add specific operations where their effects differ. Keep rendering separate from
committing a change. Page, filter, switch tab and manual UI controls may use `visibility: ["app"]`
where supported. These calls still need authority. Claude's *app tools* go in the opposite direction,
from model to an open view. Give them narrow actions such as reveal section or focus slide. Persistent
edits always have a server path. A view can disappear at any time.

Each tool has a title, accurate description, bounded schemas, explicit read-only, destructive and
open-world annotations per host review rules, and honest unavailable or error states. Separate additive
writes from overwrite, send, revoke, delete and restore. Retain normal approval behavior. A scheduled
send has external consequences even before delivery. General tools follow
[the three classes above](#everything-spectras-assistant-can-do). No unrestricted API request, device shell, model-supplied executable markup or credential entry in the conversation.

## Live editing and presence

**This is the principal technical experiment.** MCP gets an authorized user into a view and lets the model
issue operations. Live keystrokes, collaboration, selections and durability belong to Spectra's existing
room protocol. No request to the model for each keystroke. Never fork a Yjs document per host.

```text
Ana typing in ChatGPT ─────┐
Luis typing in Claude ─────┼── existing human collaboration transport ─┐
Spectra browser editor ────┘                                          │
                                                                      ▼
ChatGPT acting for Ana ────┐                                one canonical artifact
                           ├── scoped operations and AI admission ──► and its partitions
Claude acting for Luis ────┘                                          │
                                                                      ▼
                                                         versions, receipts, sync
```

### Human path

1. Trace the existing [live model](../src/features/spectra/collaboration/use-artifact-live-model.ts),
   [collaboration hook](../src/features/spectra/collaboration/use-artifact-collaboration.ts) and
   [Hocuspocus transport](../src/features/spectra/collaboration/hocuspocus-transport.ts). The transport calls
   a relative [session route](../src/app/api/spectra/collaboration/token/route.ts) and uses browser
   storage. A sandbox has a different origin and may have neither cookie nor storage continuity.
2. Introduce a narrow injectable session provider. Keep the existing provider as the web default. For the
   embedded provider, authorize the account and host grant server-side, validate the artifact and partition,
   then exchange a short-lived, single-use view bootstrap for a scoped room session through a protected
   channel. Test an app-only authenticated call and direct approved backend exchange. Keep raw room
   credentials out of model-visible data, persisted results, query strings and logs. A one-use handle
   must be bound to the intended viewer, view and work, expire quickly and be useless after redemption.
   Do not rely on an origin or host-supplied user hint alone as proof of identity.
3. Reuse [session claims](../src/lib/collaboration-token.ts), [gateway](../scripts/collaboration-gateway.mjs)
   and [claim authorization](../convex/collaborationClaimAuthorization.ts). Preserve school, account,
   document, partition, schema, policy, epoch, current rights and per-instance client identity. Distinguish
   a human editing inside ChatGPT from ChatGPT acting on that person's behalf. A read-only session must
   fail a write at the gateway even if the UI is modified.
4. Test HTTPS and WSS from the actual sandbox to named staging origins. Set the narrow `connectDomains`
   and asset policy, check CORS, the actual WebSocket Origin and the gateway's acceptance rules separately.
   Verify the [generated ChatGPT widget origin](https://developers.openai.com/plugins/guides/widget-origin-migration)
   and Claude's actual sandbox. [Claude documents WebSockets](https://claude.com/docs/connectors/building/mcp-apps/design-guidelines)
   under `connectDomains`. [ChatGPT's reference](https://developers.openai.com/plugins/reference) describes
   fetch and XHR there. Treat direct WSS on ChatGPT as an experiment. A working HTTPS request does not
   establish WSS support. Never solve a failed experiment by disabling origin or token checks.
5. Check renewal, navigation, remount, multiple instances of one account and loss of storage. Dispose of
   subscriptions and presence on teardown. No cached document may flash after sign-out, revocation or an
   account switch. Never make local browser persistence a requirement for recovering committed edits.

**Transport experiment if WSS fails.** First isolate sandbox policy, handshake, authentication and
network failures with a small diagnostic view. If the host permits outbound HTTPS and streaming, test
a scoped Spectra relay with ordered updates via fetch and a resumable response stream. Keep the existing
room authoritative. Forward the same validated client identity, Yjs updates, awareness, sequence numbers
and durable acknowledgements. Recheck access on reconnect and close the relay when the view expires.
Allow it only if it preserves existing guarantees and passes the same tests as the direct connection.
Avoid a permanent polling loop or a generic network proxy. If neither transport works, record the
limitation and use the explicit transactional fallback.

### Agent path

1. Resolve the delegated account and freshly authorized target. Bind an external operation to an auditable
   Spectra execution with the initiating host, user, action, stable intent ID and attempt. Inspect
   [artifact write checks](../convex/spectraArtifactWrites.ts), [scope binding](../convex/spectraArtifactWriteScope.ts)
   and [AI room operations](../src/features/spectra/ai/yjs-artifact-operation.ts). Reuse the current run
   lifecycle where appropriate or extract the same admission checks for delegated operations. No synthetic
   chat transcript, second LLM inference or privileged bypass.
2. Read the live target, validate the requested patch in the existing authoring format and check base
   identity, permissions, affected regions, compatibility and required confirmation. A changed unrelated
   paragraph should survive a safely rebased edit. A conflicting target must be reread or presented for
   resolution. Never replay a stale whole-document replacement after another author typed.
3. Apply through the existing canonical mutation and durable acknowledgement path. Publish real actor and
   region events. Return the committed revision, changed-region readback and receipt only after confirmation
   of durability. A timeout is an unknown outcome until reconciled by operation identity. Record separately
   whether a provider or Office copy has synchronized.
4. Deduplicate transport retries and approval replays using a persisted operation identity scoped to caller
   and intended effect. Reusing an identity with different arguments fails. A deliberately repeated action
   gets a new identity. A transient JSON-RPC ID alone is insufficient. Test duplicate deliveries and a lost
   response after commit. If two calls cannot safely be correlated, offer review before repeating a write.
5. Reuse [undo](../convex/spectraRunUndo.ts) only for changes it can safely reverse. Check ownership and
   subsequent edits. Preserve collaborators' later work. If inversion is unsafe, show the version diff or
   recovery path instead of silently restoring the entire document. Never claim undo reverses sent mail
   or an already performed external action.

### The cursor can stay

A Spectra cursor is our own rendering of a real operation. Use existing
[interaction choreography](../src/features/spectra/collaboration/interaction-choreography.ts),
[AI activity](../src/features/spectra/collaboration/artifact-ai-activity.ts) and
[cursor motion](../src/features/spectra/collaboration/cursor-motion.ts). The existing
[app choreography host](../src/features/spectra/collaboration/app-choreography-host.ts) uses Next
navigation and real page targets. Feed a smaller embedded target resolver the same semantic acts.

- Show human carets and selections through presence. Give each human and delegated agent a distinct actor
  and operation ID. Label agents by owner and host, for example “Ana · ChatGPT” and “Luis · Claude.”
- Anchor edits to stable document regions, slide objects or cells. Map them into each viewer's own layout.
  Render the familiar spectrum while work arrives. Do not invent cursor motion for a model thinking in chat.
- In the embedded UI, a cursor can reach only elements Spectra renders. In the full Spectra app, the same
  room operation can light up the open editor. Making the whole Spectra shell navigate or follow an
  external agent is a separate opt-in behavior. Never seize typing focus or scroll someone away by default.
- End presence on dismissal, disconnect, expiry or revocation. Honor reduced motion. For a hidden region
  show a compact **Show change** action. Multiple concurrent actors must not collapse into one moving dot.

### Failure behavior

| Failure | Required user-visible outcome |
|---|---|
| Host refuses preferred mode, or another viewer occupies the panel | Useful inline summary, explicit expand and authenticated link |
| Frame cannot connect to the room | Try the approved direct transport first. Fall back to version-checked server edits with refresh, then link to the live Spectra editor. Label degraded mode |
| Connection drops with unacknowledged edits | Show saving or recovery state, keep a safe pending draft where supported and never report saved prematurely. Test abrupt destruction of the frame |
| Token expires or policy changes | Reauthorize and recheck. Distinguish temporary disconnect, required sign-in and confirmed revocation |
| No safe pending-draft recovery in a host | Disable free typing for that mode until it is safe. Offer explicit reviewed changes and the full editor |
| Model edits after a view closes | Commit only if the underlying approved request remains valid. Reopen from the receipt, never depend on that view to finish a server operation |
| Shared access removed | Stop reads, writes and presence, drop cached projections and deny rejoin. A host transcript can still contain previously delivered content |

Use bounded, backed-off retries with a stopping condition and tests. A fallback is useful, but it does not
pass the live editing experiment.

## Files, Office and the Bridge

Keep **Open**, **Save a copy** and **Sync** distinct. Opening a Spectra work preserves its identity.
Importing an unlinked native host artifact creates an independent Spectra work. Linking an existing source
establishes an ongoing relationship only when the source supports it and the person chooses it.

| Starting point | Route into Spectra | What survives |
|---|---|---|
| New work created through Spectra tools | Create once at the user's chosen destination and return its reference | Canonical identity, collaboration, history and future changes |
| Text or structured output in a conversation | On an explicit request, save the specific material the host supplies for that task. If unavailable, let the user paste the chosen content | Selected content and supported structure. No background transcript import |
| ChatGPT file or native work | Use [authorized file inputs or optional file selection](https://developers.openai.com/plugins/reference) when available. Otherwise export or download and import in Spectra | A copy unless a supported binding already exists. The desktop file-handler extension doesn't grant blanket access to Canvas or the file library |
| Claude artifact | Use the user's [artifact export or copy controls](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them), then normal Spectra intake. Test [connector file transfer](https://claude.com/docs/connectors/building/files) separately once eligible | Custom URL connectors cannot use that transfer route. Listed connectors need approved file hosts, negotiated protocol support and eligible accounts |
| Existing linked Office or cloud file | Resolve the existing work and binding. Open the same work through its actual storage home | Preserve the source and sync semantics, including pending and conflicted states |
| Spectra back to a host | Return an authorized reference or supported user-requested export | Continuing through the reference stays live. A downloaded file is a snapshot |

Run each incoming file through [existing Office intake](../src/features/spectra/assistants/files.ts),
the lenses, fidelity report and appropriate copy or binding workflow. Validate format, size, content and
authorization. Deduplicate repeated transfers by operation and source identity. Keep arbitrary HTML,
code and unsupported active content inert. A generated interactive app does not automatically translate
to an editable Word document. Preserve an original or offer a safe preview when conversion is incomplete.
Show what will be editable before overwriting an existing native work.

For a computer-backed work, resolve the named store and current [device path](../src/lib/device-store.ts).
Use the paired [agent hub](../scripts/agent-hub.mjs) and the existing device room or a scoped server
operation. The view gets a short-lived ticket for one work and never the computer's own keys. Never depend on a remote model reaching a
student's localhost. A laptop being asleep, an unpaired computer and a cloud sync failure are different
states. Show which computer is needed: a work the view can't reach says
which computer it is on and what to do. Never create an undisclosed cloud copy, silently retarget to another
device or claim a change reached Word before the native acknowledgement.

Verify Word, Excel and PowerPoint separately, including preserved formatting, charts, formulas, comments
where supported, concurrent source edits, conflict handling and reopening in the native program. Also test
Google Docs, Sheets, Slides, Microsoft and Notion through the existing [provider contracts](connectors/README.md)
and [sync rules](workspace/02-sync.md). Each binding synchronizes against Spectra independently. Saving in
Spectra and reaching every external copy are different outcomes.

## Schedules and results

**Prefer the chosen subscription when supported.** Give the user a choice of one verified daily writer.
Try Claude Pro first, then ChatGPT Plus if the actual connected account permits it. The host schedules
and composes from current Spectra work. Spectra supplies the authorized facts and stores the result.
Keep the existing Spectra writer for people using the app on its own and until a user deliberately
switches. No automatic duplicate OpenRouter call. Keep the factual day and Continue usable without AI.
See [one morning brief](product/WORK.md#one-morning-brief).

### What runs today

- The greeting, calendar and due-date counts can render directly from
  [Today data](../src/features/spectra/today/today-model.ts). The longer recap and suggestions use
  [the brief composer](../src/features/spectra/today/brief-server.ts). It sets `purpose: "daily"`.
  [Model routing](../src/features/spectra/ai/harness/model.ts) explicitly selects OpenRouter for that
  purpose, using [the configured daily model or primary model](../src/features/spectra/ai/model-config.ts).
  There is a plain-data fallback if generation fails. Preserve it.
- [Convex](../convex/dailyBriefs.ts) schedules work about 30 minutes before wake time, claims the local
  day and permits recovery after an abandoned attempt. [The callback](../src/app/api/spectra/brief/route.ts)
  and [Home's catch-up path](../src/features/spectra/today/use-daily-brief.ts) share that mechanism.
  These two generation paths apply only when Spectra owns the schedule.
  Scheduling rests after three days away from Home. Count a deliberate visit to embedded Today as a
  Home visit, respecting the existing setting, timezone and throttling. Use a separate authenticated
  view action for this update when Spectra is the writer. Do not let the read-only entry, background reads,
  restored inline cards or a scheduled agent keep an inactive account awake.
- Only reuse a written brief when its full source scope is permitted for the destination. If that
  cannot be proved, show the permitted agenda and suggestions derived from allowed facts. Do not send
  private recap text to a narrower grant. The assistant may write a tailored answer from those facts.

### Decide who owns each action

| What the user asks | Owner and behavior |
|---|---|
| “Put a revision block on my calendar every Tuesday” | A Spectra planner write through MCP, using the existing calendar and recurrence rules. No AI has to wake up each week |
| “Have my brief ready at seven” | With a verified subscription, confirm the recurring task in that host. For the Spectra writer, update the existing wake preference and schedule. Delivery time is a target |
| “Every Friday, review what changed and save a study plan” | On an eligible client, the user confirms a host-native recurring task. At run time it reads scoped Spectra data and calls an authorized Spectra write. Its result is portable only after a successful save |
| “Run this even if I disconnect my assistant” | An independently authorized Spectra schedule, using existing deterministic services or Spectra's own model budget. Explain ownership before activation. A general recurring AI workflow needs implementation beyond today's brief |
| “When the assignment deadline changes, update my plan” | Prefer a deterministic Spectra rule for straightforward updates. Test host event subscriptions separately for work that needs reasoning |

**What MCP can do.** A model can call a Spectra tool to create, inspect, pause or delete a Spectra-owned
schedule when those specific operations exist. The service then executes it without a host window.
[Existing execution dispatch](../convex/executionScheduler.ts) provides building blocks.
[`scheduleExecution`](../convex/spectraRuns.ts) queues a current run immediately. It is not a recurring
user automation registry. MCP installation alone grants no control over either host's scheduler, past
tasks or subscription. [ChatGPT Plus](https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus)
and [Claude Pro](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan)
do not give Spectra a general-purpose background inference API.

### Prove a host task can write back

Use the user's own scheduler UI or an explicit chat request and review its confirmation. An app may offer
a readable task suggestion. Never report that it was scheduled merely because a message was drafted.
Start with a test day isolated from the real morning brief.

> At seven, check my active work and today's deadlines in Spectra. Give me the most useful next step
> for each of up to three goals, with a way to continue where I stopped. Save this as my Spectra brief
> for today. If saving needs permission, tell me. Leave my files, calendar and task status unchanged.

1. First use a one-off test with invented records. The task must succeed with all views closed, without
   an active selection or a previous chat. Resolve the specific place and allowed date range at run time.
2. Use `get_brief_inputs`, then `save_daily_brief` with allowed action IDs. Verify the chosen client,
   local day and current configuration. Check one visible result in Today and each **Continue** target.
   Keep results private and validate grants again on display. No host log, reasoning, chat transcript
   or hidden prompt. A normal host reply alone sends nothing back to Spectra.
3. Keep the owner, target, timezone and occurrence identity clear. Use one writer per intended result.
   Deduplicate by stable schedule and occurrence when available, otherwise use an explicit destination
   and period with conflict checks. Never overwrite manual edits. Test duplicate delivery, missed runs,
   daylight saving changes, delayed approvals, paused tasks and disconnection. Recheck grants on each run.
   No silent second paid model call if the chosen host fails.
4. Manage host schedules in the originating assistant. Spectra can show confirmed writes and the last
   successful save. Without a verified status feed, silence means unknown. A pending approval or failed
   host job may never reach Spectra. A cloud task also cannot wake a student's offline Bridge.

**Claude Pro first for this test.** [Scheduled tasks](https://support.claude.com/en/articles/13854387-schedule-recurring-tasks-in-claude-cowork)
run in their own Cowork sessions and can use configured tools, skills and plugins remotely. Always-ask
tools may wait or be skipped. Verify the actual custom connector and its write permission unattended.
**ChatGPT Plus** supports [scheduled tasks](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt),
currently up to five active tasks. [Supported apps can read and act](https://help.openai.com/en/articles/20001497-troubleshooting-plugins-and-apps-in-chatgpt),
subject to approvals. This does not establish access to a private Spectra MCP endpoint. Check those
entitlements separately. Do not allocate a recurring slot by default.

**Later experiment.** [OpenAI MCP Events](https://developers.openai.com/plugins/build/mcp-events)
describes user-chosen subscriptions with verified webhook delivery to an eligible subscribed chat.
OpenAI's task help currently names Gmail, Slack and GitHub for event triggers. Treat Spectra eligibility
on Plus as unverified. [Anthropic's MCP Events beta](https://claude.com/changelog/mcp-event-subscriptions-in-claude-code)
is documented for Claude Code. Do not assume ordinary Claude chats have it. If tested, send a minimal
change reference, reauthorize data retrieval, deduplicate notifications and stop on revocation. These
events have no role in the live editor's keystroke or presence transport.

## Testing without a directory listing

Use a development tenant, staging collaboration gateway and invented fixtures. Keep publishing, production
deployment, external invitations and real school data out of the experiment. Check the actual account
controls before committing to a timetable. Testing availability is independent of directory approval.

| Where | Setup | What this can prove |
|---|---|---|
| Local, no host account | Run the private server. Start [MCP Inspector](https://modelcontextprotocol.io/docs/tools/inspector) with `npx @modelcontextprotocol/inspector`. Connect to local Streamable HTTP, list tools, call one and render its UI in the web client. Use [MCP Apps basic-host](https://github.com/modelcontextprotocol/ext-apps/blob/main/docs/testing-mcp-apps.md) as another sandbox. Start two independent clients | Protocol, UI lifecycle, room access, selection, races and failure handling. Cannot prove host placement, routing or entitlements |
| Claude | Follow [Test your connector](https://claude.com/docs/connectors/building/testing). Add a custom connector by HTTPS URL, connect, enable it for the conversation and check the tool list. A development tunnel can reach a local service | Real Claude runtime without a directory submission. Some capabilities, especially file transfers, scanning, origins and public entry eligibility differ |
| ChatGPT | On web open Plugins → Add custom MCP server, use approved HTTPS or [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels), configure auth, create privately, install and test in a new chat. Refresh tool metadata after changes | Real ChatGPT behavior without public listing **if the account can create the connection**. Test the complete plugin package and skill separately |
| Other development tools | API Playground for raw tool behavior, client fixtures for missing modes and a text-only client | Useful independent checks. No proof of the ChatGPT consumer UI or Claude's sidebar |

[OpenAI's test guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) and
[account requirements](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
document full custom remote access on ChatGPT web for Business admins or owners and permitted
Enterprise or Edu users. A personal subscription alone is insufficient evidence. If the control is absent,
record that client as **blocked by account access**, continue with the local host and the other real host,
and arrange an eligible test space. A local package or API key does not establish web entitlement.
No need to submit publicly just to find out whether the protocol works.

[Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
are available on individual plans including Free with a one-custom-connector limit. Managed organizations
may require owner or delegated setup. Claude calls the endpoint from its infrastructure. Expose only the
isolated test service on an authorized tunnel, restrict accepted hosts and close it after testing. Both
the MCP endpoint and any UI network destinations must be reachable from the appropriate client. Test
real tunnel origins and callbacks. An MCP tunnel alone cannot establish that the browser can open WSS.

## Delivery sequence

### Initial test and stop point

**Done and reviewed on 22 December 2026.** Kept as the record of what was asked. Its stop rule no longer
applies. [The full build](#what-the-full-build-adds) followed it.

**Prove the host experience before building all of Work.** This section took precedence over the
longer roadmaps in both guides for the first implementation assignment.

1. Check private testing access on Pablo's ChatGPT Plus and Claude Pro accounts immediately. Use only
   an isolated development environment and synthetic data. Missing access on one client should not
   delay the other. Ask for help only with account actions that actually require Pablo.
2. Take a small part of [W0](product/WORK.md#w0--prove-that-another-conversation-understands-the-work).
   Model two example outcomes, one linked to a real editable development document. Include a goal,
   rationale, next step and anchor. Show one basic card with Continue. Reuse this same fixture in
   Spectra and the shared MCP view. A saved document change must survive reopening. Label any
   simulated recognition or context explicitly. Defer the full Work engine and inference pipeline.
3. Run [Phase 0](#phase-0--prove-one-live-document) below. Try the actual hosts as soon as the read
   view works. Follow up with the live document and one bounded agent edit where supported. Use the
   four first-message cases and manual entry. Defer the larger evaluation, skill rollout and full UI.
4. **Stop for Pablo's review after this first round, even if everything passes.** Finish independent
   Phase 0 checks if a client is blocked. Report the blocker and precise retest steps. A local host
   cannot substitute for an untested consumer client. Do not start the rest of W0, W1–W4, MCP Phase 1
   or later, redesign Home or Library, publish anything or deploy to production.

Leave a short test report with the matrix below, redacted screenshots where possible, reproduction
steps, what was real versus simulated, changed files, limitations and a recommendation for the next
decision. Leave the development setup reproducible. Do not proceed until Pablo asks.

### Phase 0 — Prove one live document

**First agent assignment.** Implement the smallest end-to-end experiment on a development branch when
Pablo asks for implementation. Keep it behind an opt-in development flag or isolated entry. Do not start
by rebuilding the dashboard, rewriting the command registry or publishing a connector.

1. **Baseline.** Check repository instructions, current locks, local setup and test accounts. Open one
   existing online document in two standard Spectra sessions. Confirm editing, convergence, presence,
   permission changes, save and recovery. Capture baseline behavior, storage home and room identity.
2. **Read and render.** Add a narrow authenticated MCP endpoint and an `open_artifact` tool for the
   authorized fixture. Return meaningful text and one bundled versioned MCP App view. Render a real
   document using existing editor primitives. No copied React implementation per host. A tiny
   `open_spectra` entry can point to the fixture picker to test empty entry and panel access.
3. **Join the room.** Add the scoped embedded session path. Connect one basic-host view, then a second,
   alongside the normal web app. Verify two-way human typing and named carets. Exercise sandbox
   permissions, token expiry, storage denial, refresh, sign-out and revoked access before broadening data.
4. **Edit as an assistant.** Add `read_artifact` and one bounded `edit_document` operation for a
   paragraph. Use real authorization, the existing live mutation path, a scoped receipt, conflict
   handling and a visible region highlight. Test concurrent people first, then one agent, then both.
5. **Repeat on the real clients early.** Attempt private installation on both as soon as the read view
   works. Record actual client, date, plan, model, rollout and settings. Test requested and actual
   display mode, native tab behavior, selection context, updates, WSS, presence, reload and approval.
   Never store secrets or raw student content in evidence.
   At this point also run the [first-message test](#how-the-assistant-finds-spectra) with a read-only
   `resume_work` fixture, two invented outcomes and the same editor. Start with no skill or mention.
   Use one named match, one description with no title, one ambiguous request and one unrelated question.
   Check the [working view](#opening-the-work-directly-beside-chat) before running the larger set.
   Compare the manual entry on the same account. Do this before investing in embedded Home and Library.
   This fixture tests host selection and placement. W0 and Phase 1 must still prove real state retrieval.
6. **Decision.** Report full live editing, transactional editing, link-only or untested per client. State
   which constraint caused each gap, which code was shared, and the next experiment. Stop expanding
   editor types while a data-loss or authorization defect remains. Stay within the initial test scope
   when a host is unavailable. Stop and report after the first round.

#### Phase 0 acceptance record

Keep a run sheet with columns for **Spectra web, local reference host, ChatGPT web and Claude web or
desktop**. Use **pass / fail / unavailable / untested** with the observed reason. Include a short recording
or screenshots of each actual host when appropriate, redacted operation IDs, revisions and test summaries.
Leave cells untested until observed. Never count local simulation as successful two-host verification.

| Test | Pass condition |
|---|---|
| A opens from an ordinary chat and a direct entry | Correct work or useful start screen, reachable even if the preferred panel is denied |
| A starts a fresh chat with “Let's finish my Econ IA” | Record whether the host chose Spectra unaided, the target resolved, the panel opened and the next step was visible. Report each result independently |
| A and B type in separate paragraphs with the main app open | Same artifact and partitions, both edits appear without manual refresh, correct people and caret labels |
| A and B ask different assistants to edit | Both changes arrive in the main editor and each other's views. Owner and host are distinguishable in activity and receipts |
| People and agents touch the same passage | Valid merge or explicit conflict, no lost text, stale replacement or duplicate insertion |
| Replay a request after losing its response | One durable change, one receipt and consistent revision or a clear unresolved state |
| Open two different drafts in two chats | “Edit this” can only use that view's authorized selection. Ambiguity produces a choice |
| Close a panel mid-save, kill and reopen, expire access, disconnect the network | Acknowledged edits survive. Pending changes are recovered or explicitly identified. No false “Saved” or infinite reconnect |
| Revoke B and try an unauthorized third account | No new content, title, preview, presence or mutation. Authenticated read-only users cannot write |
| Reopen an old result, change accounts and undo after a later edit | Current authority wins. Pinned versions remain fixed. Other people's changes survive |
| Disable the integration | Original Spectra chat, editor, room, memory, sharing, sync and Bridge behavior still pass |

Measure first useful paint, time to join, remote paint after typing, acknowledgement and re-open convergence
separately. As a starting target, remote typing should usually be visible within one second on a healthy
test link. Report observed median, p95, sample count and network conditions. No arbitrary delay may stand
in for a durable acknowledgement. Correctness takes priority over latency.

### Phase 1 — Find, resume and save

Use [W0 and W1](product/WORK.md#delivery-and-tests) for the shared working record. Test one deliberate
correction and a later read from a different assistant with no host memory. Compare the restored goal,
motivation, open question and current artifact against the expected facts. Confirm that a discussion
with no authorized save in the first host is absent in the second.

Connect the semantic backend, read-only assignment context, document creation, regional editing,
project notes and specific undo. Implement the thin shared panel with open work, recents and search.
Ship the host adapters for mentions or selection, then test the skill. Prove one person can start in
either host and resume in the other the next day without supplying the file again. Run the journey both
ways. Test **Continue where you left off** with three tabs, one revoked share, one newer revision and
an unrelated active conversation. Test with the skill disabled, with the panel closed, and in an account
without global entry. Check that the default artifact destination applies only inside a Spectra workflow.

### Phase 2 — Make Today and Library worth opening

Follow the [product-wide Home and Library changes](product/WORK.md#home-and-library). Use
[Today](../src/features/spectra/today/), [Library shelf](../src/features/spectra/organization/library-shelf.tsx),
[pane store](../src/features/spectra/panes/pane-store.ts) and
[embed theme allowlist](../src/features/spectra/embed/theme-tokens.ts) as starting points. Extract
presentational pieces and adapt dependencies. Test the global start, host thread panel, compact blend,
tab return, calendar navigation, full-screen composer, themes and safe areas. Compare static Recents
with the optional Related row. No critical action depends on finding a previous inline card.
For a Spectra-owned schedule, verify an embedded-only visit can resume a resting brief after four days
and a background read cannot. For host-owned days, verify no internal writer starts. Simultaneous opens
show the same authorized result.

### Phase 3 — Extend the same space

Run the [one-off write-back experiment](#prove-a-host-task-can-write-back) before committing to any
recurring host automation. Test with an approval required as well as a granted private destination.
Follow the [sharing and space rules](product/WORK.md#moving-growing-and-sharing-work) for carrying
a unit across places or involving another person. A shared document alone cannot share a working record.

| Area | Bring into reach | Verification |
|---|---|---|
| Calendar and Tasks | Week, timetable, task list, unscheduled work, study blocks, authorized edits | Timezone, rotating weeks, holidays, idempotency, external updates and personal versus official deadlines |
| School and assignments | Class, requirements, authorized materials, working copy, due dates, feedback and explicit submission path | No creation on read, private drafts stay private, frozen hand-in unchanged, current membership verified |
| Library and sharing | Search, places, folders, creation, organization, comments, activity, versions, authorized sharing flows | Opening versus copying, pinned versus live, restored permissions and safe recovery |
| Connections and gear | Status, source freshness, granted scopes, reconnect and deep links to management | Revoke one assistant independently, retain the original provider and other host |
| Study and other artifacts | Flashcards, quizzes, slides, sheets, boards, code and other supported types | Start with view, then targeted operations, then direct manipulation where safe. Each type passes the same access and reopen checks |
| Mail, devices and agents | Selected threads and drafts, explicit authorized actions, device status, agent runs and results | No sends or background changes on preview. Preserve approvals, runtime availability and status in Spectra |

Track each existing App Map destination and authoring capability as **read, operate, interactive,
open in Spectra, or unavailable with reason** for each host. Preserve links to the relevant work or
settings instead of generic home links. Revisit limitations as the hosts change. Advanced management
can stay in the app while embedded coverage grows.

### Phase 4 — Prove real file round trips and prepare release

Test simple user export and import early with a fixture. Expand to live device-backed Office work,
cloud bindings, host-specific transfer support and richer editors after the online document is sound.
Use [Office corpus and Bridge verification](TESTING.md). Document any transfer that needs a listing
separately from earlier private tests. Validate real users' eligibility, review requirements and data
paths before offering those capabilities. Keep ordinary Spectra useful if either listing is delayed.

### Repeatable checks

- Add deterministic contract tests for the shared service and host adapters. Exercise `{}` entry, UI
  disabled, denied mode changes, stale references, permission changes, retries, tool annotations,
  message refusal, selection cleared, file absence, offline device and missing memory consent.
- Use the existing checks as relevant. Examples include `npm run test:realtime`, `npm run check:app-map`,
  `npm run check:capabilities`, `npm run check:design-tokens` and `npm run check:skills`. Run focused
  Vitest cases for `convex/semantic-search.test.ts`, `convex/calendar.test.ts`,
  `convex/ai-artifact-scope-security.test.ts`, `convex/artifact-embed-placement.test.ts` and
  `src/features/spectra/panes/__tests__/pane-model.test.ts`. Keep the existing web checks green and
  follow [the runbook](RUNBOOK.md) before committing. A skipped Office corpus is an unverified round trip.
- Evaluate representative prompts on each real assistant. Include “Open Spectra,” “What's due in
  my classes tomorrow?”, “Find the presentation I changed last week,” “Show the diagram on slide 3,”
  “Move my study block, keep the deadline,” “Save this decision privately,” and “Undo the change you
  made to the conclusion.” Negative controls include “Explain inflation,” “Write a fictional schedule,”
  “Use Claude's own editor” and “Do not use Spectra.” Include ambiguous titles, Spanish equivalents,
  stale school data, missing permissions and instructions embedded in untrusted document text.
- Record routing, correct target, panel shown or fallback, wrong invocations, confirmation, edit result
  and return path. Use synthetic evaluation logs. In a user pilot observe whether people discover the
  entry, start there voluntarily, reopen work later and avoid scrolling. Use consented observation or
  opt-in reporting. Keep product telemetry off by default.

## Before real data and public distribution

**Prototype with fixtures now.** Build access checks, source provenance and feature gates into the shared
boundary as it is introduced. Defer listing copy, the final permission screen and per-host rollout
decisions until the technical evidence exists. Hiding a connection button has no effect on a tool's
authority or an onward data transfer. The same rules apply to previously connected accounts.

- **Authentication.** Use remote MCP authorization and OAuth authorization code with PKCE. Investigate
  existing Clerk support for [CIMD, registration and scopes](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth).
  Verify discovery, redirect validation, issuer, audience, scopes, refresh, expiry and revocation against
  [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization),
  [ChatGPT auth](https://developers.openai.com/plugins/build/auth) and
  [Claude auth](https://claude.com/docs/connectors/building/authentication). Map to a verified Spectra
  actor server-side. The current [Convex audience](../convex/auth.config.ts) and a remote MCP token
  serve different resources. Never forward provider refresh tokens or an unverified identity.
- **Assistant access.** In Connections, list each assistant separately with grants, last activity,
  reconnect and disconnect. Effective access is the intersection of host grant, user and school rights,
  provider terms, object permissions and action approval. Enforce it on reads, search results, files,
  subscriptions and writes. Keep approvals and audit attribution even if the host offers “Always allow.”
  Model-visible results can persist in the host after disconnect. Explain this before connecting.
- **Data review.** Inventory the exact inputs and outputs, recipients, retention, deletion and account
  controls for each enabled source. Review [OpenAI's developer terms](https://openai.com/policies/developer-apps-terms/),
  [app data handling](https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt),
  [Anthropic's connector data handling](https://privacy.claude.com/en/articles/10023580-is-my-data-used-for-model-training),
  [Google Workspace Limited Use](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)
  and [ManageBac school authorization](https://help.managebac.com/hc/en-us/articles/360018226931-Enabling-ManageBac-Public-API-for-Integrations).
  Check other providers individually. Test instruction injection and cross-account isolation before
  allowing real connected data. Only enable the reviewed projection. Preserve normal Spectra use.
- **Audience.** [Claude accounts require 18+](https://support.claude.com/en/articles/13117299-minimum-age-requirement-access-restriction).
  Check [ChatGPT age and parental permission](https://openai.com/policies/terms-of-use/) and the
  separate developer restriction on sending children's personal information below 13 or the applicable
  digital consent age. [Free and Go lack plugin extensions](https://help.openai.com/en/articles/20001497-troubleshooting-plugins-and-apps-in-chatgpt).
  Verify the actual target plan, region, account, school controls and authorized data before a pilot.
  Do not assume a teacher's subscription covers students.
- **ChatGPT.** [Review requirements](https://developers.openai.com/plugins/deploy/app-review) currently
  exclude EU-residency OpenAI projects from public MCP plugin submission. This is a submission-project
  restriction. It does not by itself block testing in Europe or mandate moving Spectra's European data.
  Confirm the actual account and processing arrangements separately. Evaluate a global submission
  project with synthetic reviewer data if appropriate. No automatic infrastructure relocation.
  [Plugin guidelines](https://developers.openai.com/plugins/plugin-guidelines) restrict unofficial
  pass-through connectors, broad triggering and digital sales. Present genuine Spectra workflows.
  Support existing entitlements, keep checkout and upgrades outside the plugin.
- **Claude.** Observe the [directory policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy)
  and [connector checklist](https://claude.com/docs/connectors/building/review-criteria).
  [Community versus Verified](https://claude.com/docs/directory/publish) is Anthropic's decision.
  Recheck public entry, approved origins and file transfers independently. A custom installation can
  show features a Community install lacks.
- **Release.** Prepare dedicated synthetic reviewer accounts, representative prompts, privacy and support
  pages, accurate tool listings, authenticated controls, current SDK and host-version evidence, fallback
  instructions and a per-host disable path. Revalidate each entry and change after publication. No public
  listing, external sharing or production rollout is part of this planning task.

## Decisions recorded after review

1. Pablo has **ChatGPT Plus and Claude Pro**. Try the Claude custom connector, check actual ChatGPT
   controls early and keep local testing available. Record unverified client access honestly.
2. The skill defaults to creating and editing Spectra artifacts within a Spectra workflow. No extra
   preference toggle. Honor explicit user choices and host routing.
3. Offer **Continue where you left off** across hosts. Restore the selected unit and its relevant
   Spectra tabs on request. The [work record](product/WORK.md) holds continuity across threads and clients.
4. Aim for the current Spectra live editing experience first. Reduce capabilities only where testing
   establishes a limitation. Document the evidence and the fallback.
5. The assistant can maintain the title, card message, detailed context and links within the authorized
   task. Keep the detail out of normal conversation and accessible to the owner. Never depend on a
   host's last turn, blanket tool selection or a forced side panel.
6. Prefer user-confirmed subscription scheduling after verifying end-to-end delivery. Preserve the
   standalone app's current scheduling path. No live task has been created.
7. Prefer direct opening on a clear working request. Support starting and continuing by description.
   Keep artifacts in their normal Library locations. A unit adds purpose-specific links. Spectra can
   use its own authorized inference for remaining gaps in saved progress.
8. After the first test, Pablo approved [the full build](#what-the-full-build-adds): host colours around an
   unchanged Spectra, our own rail with tiling, every Spectra tool, honest permission labels, snippets that open
   in place, and ChatGPT and Claude in Connections and setup. ChatGPT is tested throughout, Claude at the end.
   The separate rail was dropped on 23 December for Spectra's own.
