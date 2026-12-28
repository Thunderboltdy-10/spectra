# 12 · Code

Status: a first version, for development only. It shows in development builds of Spectra for desktop and local
instances; a released Bridge doesn't have its routes and the hosted site has neither the page nor its rail link
([The switch](#the-switch)).

## What the person sees

**Code** (`/code`) is a list of projects and threads, one thread, and beside it what changed, the files or the
terminal. A project is a folder on this computer, chosen in the computer's own folder window and confirmed there. A
thread is one conversation with Codex or Claude in that folder. Small projects made in Spectra are listed under *In
your Library* and open here too ([One project, two places](#one-project-two-places)).

- **Start**: pick a project, say what should change. Under the field: who works (Codex or Claude) and its model, how
  hard it thinks, what it may do, and where it works.
- **What it may do**: *Ask first* (the start), *Edit freely* (changes files in the folder, asks for the rest) and
  *Plan only*. There is no "do anything" choice.
- **Where it works**: this folder, or a *Separate copy* with a branch of its own (a git worktree), so that two threads
  don't get in each other's way. Only where the folder is in git.
- **While it works**: its words as they are written, each step as one line that opens (command and output, the file's
  diff), and questions as cards: Allow, Allow in this thread, Don't allow. Something added meanwhile joins what it is
  doing. Stop stops it.
- **Changes**: every file that differs from when the thread began, with its diff. The person's own uncommitted work
  from before is not counted as the thread's.
- **Files**: the folder as a tree with search, and an editor with highlighting for the languages it knows. What git
  leaves out is hidden until asked for. A save carries the version it was read at: when an agent or another program
  changed the file meanwhile, nothing is overwritten, and the person compares, keeps theirs or takes the other.
- **Terminal**: the person's own shell in the project's folder, on their computer. Ctrl+C, resizing and several at once
  work, and what it printed is still there after a reload. The first one in a project is asked for on the computer.
- **Later**: threads are still there after a reload or a restart, and go on where they were.

Without Spectra for desktop the page says in one line what it needs and links to Computers.

## One project, two places

A code project is one thing with one item in the Library, stored as the `code` type as before. Older artifacts and
shared links open as they did.

- **In the Library** it shows what it is, not its files: what it makes, else its README, else the file someone chose
  (*Show in the Library*, also open to an agent), else its name, its place and its latest threads. *Open in Code* is
  always there. There is no switch between code and preview.
- **On the Code page** are the files, the editor, the threads and the terminal.
- **A small project** (made in Spectra, or by an agent in a chat) has its files in the item and runs in the browser. **A
  folder on a computer** has only its name, computer and id in the item; its files are never in it.
- **A Visual** is something interactive saved from a chat: a graph, an explanation that moves. It is stored as `code`
  but reads as a Visual everywhere (name, icon, card), opens on the thing itself and shows no code; *Open in Code* is
  in its bar. `shared/saved-visual.ts` recognises it by how it was saved, so older ones count.

Nothing runs on Spectra's servers: a project runs on the person's computer, a small one in the browser.

## Where a project is kept

| | Files | Works on |
| --- | --- | --- |
| This computer (the start for a folder) | Only there | That computer |
| With a backup | There, and a copy in the person's account | That computer; can be brought to another as a new folder |
| Online | Not built, see [Next](#next) | |

**Backup** is chosen in the project's menu. Spectra for desktop makes it and the open Code page carries it, at once and
then as often as the person's other backups, only when something changed. After the first, only changed files go; once a
week, if anything changed, all of it goes again and the older packs are deleted.

- *Never in it*, whatever git says: `.env` and its like, `.netrc`, `.npmrc`, credentials and key files
  (`backup::is_key`, the same list as `isKeyFile` on the page). Also left out: what `.gitignore` leaves out, and
  modules, caches and builds of every common language even without a `.gitignore`. A name that may be someone's own
  (`build`, `target`, `vendor`) is left out only beside the file of the tool that fills it, or never when git has it.
- Git's history isn't in it. Files over 12 MB aren't either; the dialog names them.
- It is in packs of about 8 MB, compressed, stored like the desktop backups. `codeBackups` holds a row for each: size, number of
  files, whether it begins or ends a whole backup. The names of the files are inside the packs. Only the item's owner can
  add, read or drop them; sharing the item in the Library shares none of it. It isn't end-to-end encrypted.
- *Bring it here*, on the item, asks for a place in the computer's own window and makes a new folder and a new project
  there. It never writes into a folder that is there already, and checks each file against its hash. The two aren't
  kept the same afterwards.
- Turning it off, or deleting the item for good, deletes what was stored.

**Passwords files** open and save on their computer only. Another device sees neither their contents nor their names.
Agents are kept from them too:

- *Claude* gets rules that refuse to read `.env` files. Anthropic's rules cover its own reading and the commands it
  recognises, not a script that opens the file itself, nor a search over the whole folder. With Ask first the person is
  asked before a script runs.
- *Codex* gets a permission profile that closes them in its own sandbox. On Windows this needs Codex's full sandbox;
  with the simpler one there is only a sentence asking it not to.

## What stays on the computer

Without a backup, all of it: the folder, the diffs, the conversation, the thread names and the project list are kept by
Spectra for desktop, in `code/threads.sqlite` beside its other data. The page talks to it at `127.0.0.1`. The item in the
Library holds only the project's name, its id and the computer's name; its README is read from the computer each time. Conversations and terminals are never in a backup.

What does leave is what the person's own Codex or Claude sends to OpenAI or Anthropic to do the work, as when it runs
in a terminal. The page says so under a new thread. Pictures and embeds in an answer show as links, so that opening a
thread fetches nothing.

## How it works

`bridge/bridge-core/src/code/`:

| File | What it does |
| --- | --- |
| `claude.rs` | Runs the installed `claude` with `-p` and stream-json both ways, permission questions on the same line |
| `codex.rs` | Runs the installed `codex app-server`, JSON-RPC over stdio |
| `model.rs` | What both become: one kind of thread, item and question |
| `mod.rs` | The threads that are running, what the page is told, stopping, closing after 30 idle minutes, resuming |
| `store.rs` | The SQLite file. Every read is by deployment and account |
| `files.rs` | The tree, search, reading and saving a file at a version |
| `terminal.rs` | The person's shell, in a pseudo-terminal |
| `backup.rs` | What belongs in a backup, its packs, and bringing one back |
| `git.rs` | Pictures of the folder through a git index and object folder of our own; separate copies |
| `folder.rs`, `process.rs` | Which folders are refused; starting a program and ending everything it started |
| `wire.rs` | `POST /v1/code` and the WebSocket `/v1/code/live` |

The page is `src/features/spectra/code/projects/`, its styles `src/styles/spectra-code-page.css`. It uses the shell,
buttons, menus, dialogs, page states, rich text and provider sign-in that are there already. Its composer is its own,
and the island is not shown on this page: what is typed here goes to the agent on the computer and must not be
mistaken for a message to Spectra. Autocorrect is off on the page, since it changes names and commands.

### What the modes mean

| | Claude | Codex |
| --- | --- | --- |
| Ask first | `default` | `on-request`, sandbox `read-only`, no network |
| Edit freely | `acceptEdits` | `on-request`, sandbox `workspace-write`, no network |
| Plan only | `plan` | `never`, sandbox `read-only`, told to plan |

These are set on every start and win over the person's own defaults, including a Codex set to full access. Three
things to know:

- Claude Code runs commands it knows to be harmless (`echo`, `sleep`, `git status`) without a question, and follows
  the allow rules the person has in their own Claude settings.
- Codex reads without a question, because its sandbox can't write. With `untrusted` it asked for each read. A small
  model then took the sandbox for a refusal and gave up, so with Ask first one sentence before each message tells it
  to ask. The sandbox is the guard; the sentence only gets the question asked.
- *Allow in this thread* never reaches further than the thread: rules go to the session, not to the person's settings.
  For Claude's edits it is the same as switching to Edit freely, and the page shows that.

### Security

- Folders come only from the computer's own window, never from the page as a path. Refused: a drive, the home folder
  or anything above it, and system, program and key folders. The path is resolved before it is checked.
- Each request needs a session that belongs to the page's origin, like the rest of Bridge. The WebSocket needs a known
  origin, and the session in its first message.
- The page names a thread and a file in it. Paths that leave the folder are refused.
- A terminal starts only from the page's own session and origin, after the person agreed on the computer, once for each
  project. No agent can write to it: it isn't among the things a thread can reach.
- Requests from Codex that Spectra doesn't know are refused, not allowed. Requests from MCP servers for input are
  declined, so an MCP tool that needs a yes doesn't work here yet.
- A command is shown as it runs. The shell around it is left out only when it is the computer's own.
- Stopping ends the program and everything it started (on Windows, through a job object).

## Whose subscription, and what is allowed

Spectra starts the program the person installed and signed in to. It never reads, copies, keeps or sends their
tokens; signing in happens in the provider's own window. API keys in the person's environment are left alone, and
Claude's thread says so when one is being used, because it is billed differently. Read on 28 December 2026:

**OpenAI: allowed.** The app server is made for this: "Use it when you want a deep integration inside your own product:
authentication, conversation history, approvals, and streamed agent events"
([App Server](https://learn.chatgpt.com/docs/app-server)). A ChatGPT sign-in or an API key both work with local Codex
([Authentication](https://learn.chatgpt.com/docs/auth)). Spectra says who it is in `clientInfo`.

**Anthropic: allowed under conditions, and the pages don't read alike.** From
[Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance):

- Running Claude Code in a product "requires agreeing to our Commercial Terms of Service", the program "must not be
  modified", and customers "may not remove, disable, or restrict any authentication method built into it".
- "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route
  requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." Sign-in "must complete through
  Anthropic's own flow".
- It doesn't "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude
  subscription, including where a platform hosts Claude Code".
- "Advertised usage limits … assume ordinary, individual usage".

The [Agent SDK page](https://code.claude.com/docs/en/agent-sdk/overview) is stricter: "Unless previously approved,
Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products". The
[help centre](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) says that
"Claude Agent SDK, claude -p, and third-party app usage still draw from your subscription limits".

Our reading: the person's own unmodified program, signed in by them in Anthropic's flow, is the permitted case, and it
is the only one built. Because the pages differ, **ask Anthropic in writing and accept the Commercial Terms before this
is released**. If the answer is no, Claude here becomes API key only; nothing else changes. Their logo also needs
written permission; the name in plain text doesn't.

### Their clouds

Not built.

- **Claude**: `claude --cloud "task"` starts a session and `claude -p "…" --cloud <id>` adds to one
  ([Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web)). Following it from another app
  isn't documented, and it can upload the repository. It would need its own clear question first.
- **Codex**: started from its own app, website, GitHub, Slack or Linear ([Cloud](https://learn.chatgpt.com/docs/cloud)).
  The installed `codex` 0.179.0 has no command for it.

## What is borrowed

Ideas, no code, from [T3 Code](https://github.com/pingdotgg/t3code) (MIT, © 2026 T3 Tools Inc., read at commit
`2415d7fe5ad23174bd6235127756be377945ea88`): one timeline for every provider, named modes over each provider's own
settings, pictures of the folder kept outside the person's git, a worktree per thread, adding to a turn that is
running, changes beside the thread. Its sign-in works as ours does: the provider's own program keeps it. Unlike T3 Code,
nothing here starts with full access. No notice is needed while no code is copied; if any is, its licence and copyright
line come with it.

From ChatGPT and Claude Code: questions as cards in the thread, "allow in this thread", a plan to agree to before work.

## The switch

`code::AVAILABLE` in Bridge is true in development builds only, and `CODE_AVAILABLE` on the web follows the development
port. To release it: both on, the page in the App Map, a Bridge release, then the web. An older Bridge answers 404 and
the page says it needs an update.

Before that:

1. Anthropic's written answer, and the Commercial Terms.
2. A try in the real development app: its folder window and confirmation compile but were not pressed.
3. macOS and Linux: ending a program's children is written for them, and was neither compiled nor tried.
4. The release build run as in the `bridge` skill.

## Trying it

```
cargo run -p spectra-bridge-core --example code_page -- <folder> <page origin> <data folder> <deployment> <account id>
```

It serves the real routes on 47625 without the desktop app's window, and prints the session to put in the page's
`localStorage` as `spectra.bridge.session`. Its folder window always gives `<folder>`. Threads use your own
subscription, so use a throwaway folder and tiny prompts.

## Limits today

- 200 items at a time, older ones on request. One file's diff shows up to 400 KB; a step keeps about 60,000 characters.
- A folder without git has no Changes list and no separate copy; each edit still shows in the thread.
- Deleting a thread removes its separate copy only when git finds nothing unsaved in it; otherwise the page says where
  it stays.
- A file opens up to 4 MB, and search gives 60 names. A terminal keeps its last 1 MB of output.
- No pictures or files in a message, no commit or pull request button, no slash commands.
- A backup runs while the Code page is open in a browser on that computer, not otherwise.

## Packages added

`portable-pty` 0.9 (MIT); `@xterm/xterm` 6 and `@xterm/addon-fit` (MIT), loaded when a terminal is first opened;
`@codemirror/merge` and `@codemirror/legacy-modes` (MIT).

## Next

1. **Online**: the same files on every device, open and editable from any of them. It needs syncing in both directions,
   with what happens when two computers, an agent and a browser change one file. The packs and the list of what is left out are
   ready for it. A project with a passwords file still runs only on its computer.
2. Commit, and open a pull request, from Changes.
3. Pictures and files in a message.
4. MCP tools that ask, as a card.
5. Undo to before a message, from the pictures of the folder that exist already.
6. Claude's cloud, once following it is documented, with a clear question before anything is uploaded.
