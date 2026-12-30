# 12 · Code

Status: for development only. It shows in development builds of Spectra for desktop and local
instances; a released Bridge doesn't have its routes and the hosted site has neither the page nor its rail link
([The switch](#the-switch)).

## What the person sees

**Code** (`/code`) is where someone makes software with Spectra, whether or not they read code. It opens on its home;
a project opens on its chat. The island is at the bottom, its field always open as on Home, and is how anything is asked for.

- **Home**: a low chart of how much was used ([Use](#use)), the projects as pictures ([Their pictures](#their-pictures)), and
  which models were used. **Edit view** takes sections away, brings them back and moves them, as on Home; it is the same
  part (`components/ui/edit-view.tsx`), kept in `appearance.codeSections`. **New project** makes an empty one, opens a folder, or brings a repository from GitHub. Saying what to make in the island begins one
  too: "Make a snake game" makes the folder, the chat and the game.
- **A sidebar of its own** goes from project to project, one row each: the project is its chat, so nothing says
  "Main chat" under it, and only helpers at work stand there. What is going on (working, waiting for an answer, something
  new) is said on the row itself, which never grows. It can be put away, lies over the page where there is no room beside it, and
  isn't there before the first project (`project-rail.tsx`). A project whose item is in the Library's Trash is not listed, and is back when that is restored.
- **A project works like a work**: one main chat, never deleted, with helpers beside it. Underneath it is a
  `workUnits` row with `code` on it (`convex/codeProjects.ts`), left out of every list of works. Five
  helpers work at once in a project and one more waits its turn; a helper that changes files gets a copy of the project,
  and the chat brings its work back in ([HARNESS.md](../ai/HARNESS.md#helpers)).
- **Models work as in any chat** ([07](07-ai.md#choosing-who-answers)), with one rule more: only an AI with tools for the
  project's files works in it. At a limit the next best model of the same maker goes on in the same conversation and the same
  folder, then the other maker if the person's order has it, and then it waits. Spectra AI is passed over; a chat that is
  set to it on purpose can talk about the project, not change it. The bridge is only told the new model and level
  (`set`): `claude.rs` and `codex.rs` go on in the conversation they have.
- **The island in a project** looks as it does in any chat. The menu on its icon also has the project, its branch, whether
  it works in a separate copy, and under Permissions **what it may do**: *Careful*, the person's general choice (*Balanced* or *Custom*, where every project begins), *Full access* for
  this project, and *Plan only* ([What asks](#what-asks)).
- **No code is shown** until someone asks for it. **Start** runs the app beside the chat. Files, Changes, App and
  Terminal open in one panel beside the chat, closed to begin with. The app opens by itself when Spectra started it.
- **Changes**: what isn't committed yet, with each file's diff, the commit, and the way to GitHub ([GitHub](#github)).
- **Files**: the folder as a tree with search, and an editor. What git leaves out is hidden until asked for. A save
  carries the version it was read at: when an agent or another program changed the file meanwhile, nothing is
  overwritten, and the person compares, keeps theirs or takes the other.
- **Terminal**: the person's own shell in the project's folder. The first one in a project is asked for on the computer.
- **Undo** under a reply takes back what that message changed, files too. A file changed since is named and left.

Where the project's computer isn't there, the chat can still be read, and one line says which computer has it. Without
Spectra for desktop, small projects are made and run in the browser.

### Running it

One **Start** button (`code/work.rs`, `code/app.rs`). What it runs: the command set for the project, by the person or by
the AI (`code_project` *set_start*); else the `dev` or `start` script with the package manager whose lockfile is there;
else a Python program; else the page itself, served by Bridge from the folder on its own port.

- It shows inside Spectra with its address, reload, open in the browser and Stop. One that refuses to be framed offers
  only the browser. One without a page says it runs in its own window.
- Stop ends everything it started; so does closing Spectra for desktop, disconnecting, or another account pairing.
- A command is asked for on the computer the first time in each project. A plain page needs no question. A request from
  the server never brings a question onto the screen: the AI is told that it is ready to start instead.

### Use

`convex/aiUsage.ts` and `code/ai_usage.rs`; the arithmetic is `shared/code-usage.ts` and `shared/ai-price.ts`.

- Tokens or cost, over 24 hours, 7, 30 or 90 days, as bars that touch (`components/charts/touching-bars.tsx`, also on
  Profile): **a colour for each project**, the seven most used by name and the rest as "Everything else". A project keeps
  its colour, by the order the projects were begun; its picture has the same one. Then totals, and a table by model or by
  day. Kept by the hour in UTC, and summed into days on the person's own clock.
- An hour knows its project (`hours[].project`) since 29 December 2026. What was used before isn't counted here.
- **Cost** is what the same use would cost with an API key, and says so. A model without a known price reads "no price"
  and is left out of the sum. Nothing here is what a subscription costs.
- It counts what went through Spectra for code; all of Spectra is on Your activity. **Include everything on this computer** also reads the numbers in Codex's and
  Claude's own logs, after a question. Only model, time, token counts and the folder's name are read, on the computer; no words. A folder
  that is a project here counts to it, and a separate copy counts to the project it was made from.

### Their pictures

A project's picture shows what it is (`home/project-picture.tsx`). Behind, its main file as the lengths of its words, in
its colour. In front, what it makes: the app itself, small and not to be pressed, while it runs; otherwise its page in
its own colours, a board for a game, or the line that starts it. One that is being worked on has a light passing through it.

- For a folder, Bridge reads the look (`code/look.rs`): lengths, language, up to four colours and the page's title. No
  words of the code leave the program. For a small project the page reads it from the files, one after another, for the
  nine latest, and again only when one changed (`home/small-looks.ts`).
- The last forty are remembered in the browser, so a project keeps its picture while its computer is away. An older
  Spectra for desktop tells no look; its projects get plain lines.

## One project, two places

A code project is one thing with one item in the Library, stored as the `code` type as before. Older artifacts and
shared links open as they did.

- **In the Library** it has two tabs, **App** (a large Start, then the app running) and **README**, and **Open in Code**
  above them. No bar of tools and no files.
- **On the Code page** are the chat, the files, the changes and the terminal.
- **A small project** has its files in the item and runs in the browser. **A folder on a computer** has only its name,
  computer and id in the item; its files are never in it.
- **A work can hold a project**, linked like any artifact. One the AI makes in a work's chat is in that work by itself.
- **A Visual** is one standalone piece saved from a chat or made to be kept: a graph, an explanation that moves. It is
  stored as `code` but is a kind of its own everywhere: name, icon, card, filter, search, and `visual` for the AI. It opens
  on the thing itself and shows no code. **Turn into a code project**, in its menu, makes a project with its file and
  leaves the Visual. `shared/saved-visual.ts` recognises it by how it was saved, so older ones count.

Nothing runs on Spectra's servers: a project runs on the person's computer, a small one in the browser.

## From another device

Someone at school or on a phone opens Code and works with a project on their own computer, while Spectra for desktop
runs there. The page asks this computer first; for a project elsewhere it asks through the hub (`scripts/agent-hub.mjs`), which
knows each computer by its device id. The page's side is `code/projects/afar/`.

| | Who |
| --- | --- |
| **Looking**: the projects, the chat as it goes, files and search, changes and branches, whether the app runs, the models and use of that computer. **Stop**, a "Don't allow" without words, and taking a device out | The account, signed in |
| **Everything that can make something run**: writing in the chat, answering, allowing, trying again, undoing; saving any file, committing, changing branch, copies; starting or restarting the app, and seeing it: an app takes whatever is sent to it; a terminal; a new project or folder | A device that was let in |
| Full access, "never ask", the rules, backups, signing in to Codex or Claude, a password file's name or contents | Only on the computer |

- **One rule, decided on the computer** (`afar.rs`, `needs_no_yes`; `work.rs`, `Ask::looks`): a device that wasn't let in looks, and nothing
  it says makes anything run. The field says so in its own place, with the button that lets the device in; what was typed waits.
- **The same for what goes round through the server.** Spectra's server speaks to the computer too, and a stolen session can
  speak to the server. So whatever makes a run work in a project carries a *go-ahead*: the page makes up a word, tells the computer
  its fingerprint over its own line (or directly, on the computer itself), and sends the word with the message (`code/say.ts`). The
  server passes on only the fingerprint (`code/go-ahead.ts`), the computer knows it or refuses (`go_aheads` in `threads.sqlite`,
  14 days, gone at once with the device), and nobody who reads what is kept can use it again. For a project's chat the server asks the computer before the message is
  written down (`may-work`, `convex/letIn.ts`). A run keeps its go-ahead only while everything said into it came with one; its
  helpers get the same. So a run begun on the computer or on a device let in goes on when it is watched from elsewhere, and one
  begun in an ordinary chat by a device that isn't let in is refused at the project's tools in a plain sentence. ChatGPT, Claude and
  schedules can't give one.
- **What a run is told is written only by the server.** `shared/from-server.ts` lists those Convex functions; the server adds a mark
  that lasts five minutes, made with `SPECTRA_COLLAB_BRIDGE_KEY`. A page's own call is refused.
- **What this doesn't stop**: words a stolen session leaves where an AI reads later (a document, memory, instructions, an ordinary
  chat) can still mislead an AI the person starts themselves. They are there to see, and what the permissions ask about is still asked.
- **Letting a device in.** The page shows four digits, and a window on the computer shows the same with the device's name.
  Somebody has to press yes there. What proves the device afterwards is a key made in its browser that can't be read out
  of it: the computer sends new words each time and checks their signature. A stolen session or cookie doesn't have the
  key. It lapses after 60 days without use, and is taken back in Settings, Permissions on the computer, which closes its terminals at
  once. A no is final for ten minutes, and six asks an hour are shown.
- **The hub** passes a line only between a page of Spectra's own origin with a five minute ticket and a computer of the same
  account. The line ends with the ticket unless the page shows a newer one, so it is gone at most five minutes after a session is.
  Bridge decides what may be asked over it (`afar.rs`): a list of what goes, everything else is refused.
  The gateway sees what passes; it keeps none of it.
- **A running app** gets an address of its own on another domain (`SPECTRA_APPS_ORIGIN`), with a name of 40 random characters. The
  name opens nothing: the page has a key that works once and becomes a cookie only that browser holds. Only Spectra may frame it,
  and a frame is handed the key by Spectra's page, never in its address: a shared visual can't open an app with a key of its maker.
  The computer answers from the port of that project's app alone, and only a line that shows the word it just gave a device that
  was let in (`see-app`, good once, for a minute). It ends with the page, and within seconds of the device being taken out.
- **When it can't be reached** the page says so at once: off, asleep, needs an update, disconnected from Spectra, or no
  connection here. A line that broke is tried four times over eight seconds. For a computer that is off or asleep the page in front
  looks six times more over eight minutes, without a word. After that only when the page or the network comes back, the computer
  shows itself, or the person asks.

## GitHub

Through the GitHub App [Spectra for GitHub](https://github.com/apps/spectra-for-github) (`SPECTRA_GITHUB_CLIENT_ID`,
public). There is no client secret and no private key.

- **Connecting** is GitHub's device sign-in: Spectra shows a code, the person types it on github.com, then chooses which
  repositories. It is on the Connections page and offered in Code where it is needed.
- **The key** lasts eight hours. It is encrypted in `githubAccounts` with its refresh key and renewed on the server, one
  renewal at a time. Bridge gets it with the one request that needs it. It is only in that git's surroundings, given by a
  credential helper that answers for `https://github.com` alone; never in an address, a file, a log or what the AI reads.
- **A computer gets the key only after the person's yes, once for each computer.** Connecting a computer asks for nothing
  but a session, and the key works after that session has ended. So the first Push, "Bring them in", "Put it on GitHub" or
  "From GitHub" on a computer asks "Confirm it's you" at that button, then goes on.
  - *One door:* `lendKey` in `code/github-server.ts`. It asks which computer, then sends the key to exactly that one (the hub's
    `store-at`: never another computer instead). `code/__tests__/github-key.test.ts` fails when another place takes the key.
  - *The yes* is on the computer's row (`bridgeDevices.github`, `convex/githubComputers.ts`), written only over the server's
    signed gateway. It belongs to one pairing: connected again, it is asked again. One proof counts for one computer.
    A named computer that is gone has no stand-in, and the question says when the computer was connected: anybody with the
    session can connect one under a name the person knows.
  - *The proof* is the one under [Confirm it's you](#confirm-its-you), shown after the question was asked.
  - *An AI, a helper or a schedule* can't answer it. It stops there, nothing is sent or lost, and it says what to press.
- **What can be done**, by the person in Changes and by the AI (`github`, `code_project`): clone, make a repository
  (private to begin with), branch, commit, push, open and change pull requests, read checks and why they failed, read and
  write issues. **Always asked first**: making something public, merging, deleting a branch online, and pushing over
  what is there.
- **Who a commit is by**: the person, with their GitHub name and address, or GitHub's `noreply` address when they hide it.
  Beside them `Co-authored-by: Spectra`, and at the end of a pull request "Coded in Spectra". One switch for everything
  and one for each project; a project whose own rules say no co-author gets none (`repo.rs`).
- A project's own hooks run without the key.
- **Disconnecting** deletes the keys at once. Taking the app off the repositories is done at GitHub, and the page links there.
- Server code that has no session reads a project through `githubProjects(accountId)` in `code/github-server.ts`;
  schedules use the tool `read_code_project`.

### Confirm it's you

Three things go on working after the browser session that asked for them has ended. So a session alone isn't enough for them:
the person must have shown in the last ten minutes that it is them.

| What | Where it asks |
| --- | --- |
| Signing in Spectra for desktop through the browser | "Sign in the app" (`/desktop/sign-in`) |
| Connecting ChatGPT or Claude | "Connect" (`/connect-assistant`) |
| A computer getting the GitHub key, once for each | Push, "Bring them in", "Put it on GitHub", "From GitHub" |

- **Someone who has just signed in or signed up isn't asked.** Anyone else sees "Confirm it's you" at the button they pressed,
  and what they pressed goes on by itself afterwards. "Not now" does nothing and says so; they can press again.
- **How they show it:** password, passkey or a code, with their second step if they have one. What they type goes to Clerk
  alone. Clerk can't check Google or Microsoft this way, so those people sign in again and come back to the same page. In
  Spectra for desktop they do it once in their browser.
- **Who decides:** the server, from the session's own token and from Clerk (`lib/fresh-proof.ts`, `strict_mfa`), never from what
  the page says. A session that began with a sign-in ticket counts as new at Clerk although nobody showed anything, so
  tickets are noted (`accounts.signInTickets`, `convex/signInTickets.ts`) and such a session has to show it first.
- **A new place that hands out a session, a ticket or a pass** makes `lib/__tests__/lasting-passes.test.ts` fail until it is listed there.
- Connecting a computer in the browser asks for nothing more than a session, on purpose. Connected computers are on the
  Devices page, where each can be taken out. The calendar's secret link asks for nothing more either: it only reads the
  events kept in Spectra, and "Stop" on the calendar ends it.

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

- *Claude* has every call judged by Bridge before it runs, reading too, so opening a `.env` file asks, while planning as
  well ([What asks](#what-asks)). With "Passwords and keys" off, Claude's own rules leave those files out of its searches
  too. A script that opens the file itself can't be seen.
- *Codex* gets a permission profile that closes them in its own sandbox. On Windows this needs Codex's full sandbox;
  with the simpler one there is only a sentence asking it not to.

## What stays on the computer

Without a backup, the folder, its files and the diffs are only there, and Spectra for desktop keeps the list of folders in
`code/threads.sqlite`. The page talks to it at `127.0.0.1`. The chat is a thread like any other, kept in the person's
account: its words, one line for each step and the last 4 KB of what a step printed. The item in the Library holds only the project's
name, its id and the computer's name; its README is read from the computer each time. Terminals are never in a backup.

What does leave is what the person's own Codex or Claude sends to OpenAI or Anthropic to do the work, as when it runs
in a terminal. Pictures and embeds in an answer show as links, so that opening a
thread fetches nothing.

## One connection

Codex and Claude are reached the same way from every thread, one in Code and one anywhere else. The contract is
`shared/agent-session.ts`; Bridge's side is `code/session.rs`, the server's `ai/harness/session-runtime.ts`.

- **One conversation per thread.** Bridge keeps the program running while the thread works and for ten minutes after, then
  closes it; the next message resumes it. A message sends only that message.
- **A run attaches to it.** Everything it says is numbered. A server request lives five minutes, so a longer task is
  picked up by the next request "after n", and nothing is missed or done twice. The page doesn't need to be open.
- **Bridge starting again** loses only the numbering: the server opens the kept conversation once more.
- **Stop** ends the turn and keeps the conversation. **Edit** and **Try again** go back to before that message.
- **Hidden.** Spectra's threads never show in the programs' own lists. Claude leaves out what was started with `-p`. Codex
  shows what it saves, so each account has one archived "Spectra" conversation, and every thread is attached to
  that one. A Codex that can't do this gets a conversation it doesn't save, and today's transcript; never a visible one.
- **Kept.** Claude deletes its files after 30 days, so after each turn Bridge copies the conversation to
  `code/kept` in its own data, and puts it back when it is missing.
- **Deleted with the thread.** Deleting a thread for good deletes the program's conversation and the copy. For a computer
  that is off it waits in `agentForgets` until the computer is back.
- **Another way when it can't be used**: another computer, a change between Codex and Claude, a missing file or an
  older Spectra for desktop. A new conversation then begins from the thread's words. The older relay stays for older versions.
- **Instructions** are Spectra's own for both (`--system-prompt-file`, Codex's base instructions). The person's own
  instruction files and settings are read only once a project is open. Neither program is changed.
- **Stored in Spectra**: the words, one line per step, and the last 4 KB of what a step printed.

`SPECTRA_AGENT_SESSIONS=0` on the server turns it off, and every thread takes the older relay.

### Signing in

In Spectra, with no terminal opening by itself (`code/sign_in.rs`, `ai/provider-setup.tsx`):

- **Claude**: its own `claude auth login`, hidden. Spectra shows the link when it is on `claude.ai`, `claude.com` or
  `anthropic.com`, takes the code the person is given, and hands it to the program once.
- **Codex**: its own sign-in link, which finishes by itself; from another device, a code to type on OpenAI's page.
- **An API key** instead, given to the program the same way. **A terminal** instead, for who wants one.
- The code and the key go from the page to Bridge on the same computer. They are never sent to Spectra's servers, stored,
  logged or put in an error. Bridge leaves the account's address out of what it passes on; only the kind of account is told.

### Kept current

The models somebody can choose are the ones the installed program lists, so an old program means old models. Spectra for
desktop keeps both current (`bridge/bridge-core/src/agent_relay/`):

- **Every copy is found** (`copies.rs`), with how it came: its maker's installer, npm, pnpm, bun, Volta, Yarn, winget,
  scoop, Homebrew, or inside its maker's own app. Work runs on the newest one that answers.
- **Each is updated the way it came** (`updates.rs`). Where Codex can't be (it belongs to an app, another program has it
  open, there is no right to change it), Spectra keeps its own copy beside itself (`own_codex.rs`): OpenAI's official
  package, checked against its checksum, used only once it has answered with its version. It signs in with the same
  `~/.codex`. Claude Code has no such copy: a copy that can't be
  updated from here is said in Connections.
- **When**: a minute after the start the makers are asked for their newest, then every four hours. A release waits a day,
  three at most for who releases daily, and not at all when a chosen model isn't known here or somebody presses Update.
  Nothing is replaced while a program works. What starts meanwhile waits, and says so. One update runs at a time.
- **When it fails** it is tried once more six hours later. Connections shows the version, the newest one, why it didn't
  work, and a button. An installer is never closed half way.
- **What is known is shown at once** (`standing.rs`): version, account kind, models and usage are kept on the computer,
  with their age, and read again behind: right after an update or a sign-in, when a model is refused as unknown, and
  otherwise at most once an hour for models. Running sessions report usage as they go, so no program is started for a
  number that is already known. A page hears of a change through `identity:session` (`programs`).

A development build only reads the person's own copies. To try installs, start it with `SPECTRA_TEST_PROGRAMS=<folder>`:
it then knows only the copies in there (`path/`, `home/`) and keeps its own in `own/`. `SPECTRA_TEST_RELEASES=<address>`
takes the makers' answers from a server of yours. An installed Spectra ignores both.
`cargo test -p spectra-bridge-core --lib an_update_for_real -- --ignored --nocapture` does one update that way.

## How it works

`bridge/bridge-core/src/code/`:

| File | What it does |
| --- | --- |
| `claude.rs` | Runs the installed `claude` with `-p` and stream-json both ways, permission questions on the same line |
| `codex.rs` | Runs the installed `codex app-server`, JSON-RPC over stdio |
| `judge.rs`, `shell.rs` | What an agent may do without asking: the list, and the reader of Bash and PowerShell lines |
| `model.rs` | What both become: one kind of thread, item and question |
| `mod.rs` | The threads that are running, what the page is told, stopping, closing after 30 idle minutes, resuming |
| `store.rs` | The SQLite file. Every read is by deployment and account |
| `files.rs` | The tree, search, reading and saving a file at a version |
| `terminal.rs` | The person's shell, in a pseudo-terminal |
| `backup.rs` | What belongs in a backup, its packs, and bringing one back |
| `git.rs` | Pictures of the folder through a git index and object folder of our own; separate copies |
| `repo.rs` | Branch, commit, push, pull and clone; bringing a copy back in; taking back one message's changes |
| `app.rs` | Starting, showing and stopping a project's app; serving a plain page |
| `work.rs` | What the page and the server ask of a project (`do: "work"` of `/v1/code`, and `code` on the store connection, local or through the hub) |
| `look.rs` | What a project looks like from outside, for its picture |
| `ai_usage.rs` | Token counts from Codex's and Claude's own logs, by hour, model and folder |
| `folder.rs`, `process.rs` | Which folders are refused; starting a program and ending everything it started |
| `wire.rs` | `POST /v1/code` and the WebSocket `/v1/code/live` |
| `afar.rs` | What another device of the person may ask, letting one in, and its terminals ([From another device](#from-another-device)) |
| `afar_app.rs` | A running app for another device, from that app's port and nothing else |

The page is `src/features/spectra/code/projects/`, its styles `src/styles/spectra-code-page.css`. It uses the shell,
buttons, menus, dialogs, page states and rich text that are there already, and the island for everything that is said.

**Separate copies.** A copy is a git worktree that begins from the project as it is, uncommitted work too. It comes back
as a three way merge into the project, not committed. Lines changed on both sides are marked the way git does, and the
AI is told which files to put right. A copy goes once its work is in the project.

### What asks

The person's permissions ([07-ai.md](07-ai.md#permissions)) hold in a code project too. Bridge decides, not the model and
not the program: `code/judge.rs` reads the real command before it runs, through chains, pipes, subshells, `cmd /c`,
`powershell -Command`, encoded commands and aliases, and says what kind of thing it does. `code/permit.rs` has the answer
for each kind.

| Kind | Row | Balanced |
| --- | --- | --- |
| Reading, making and changing files in the project, building, testing, installing what it names, running the app, git on its own branch, reading the web, deleting what the agent made in the thread | Working in a project | Goes |
| Other deleting, and throwing work away (`git reset --hard`, `checkout --`, `stash drop`, deleting a branch) | Deleting files it didn't make | Asks |
| Other folders, installing programs, ending ones it didn't start, a person's own MCP tool that changes something, and what can't be read for certain | Outside the project's folder | Asks |
| `.env` files, keys, what the computer keeps signed in | Passwords and keys | Asks |
| Publishing, a forced push, sending files out | Sharing and publishing | Asks |
| Admin rights, system settings and services, running something downloaded | The computer itself | Refused |
| Spectra's own data, its address on the computer, the agent's own settings and hooks | none | Refused, with Full access too |

- **Don't ask again** keeps the answer for that kind of action in that project (`rules` in `threads.sqlite`). The kept
  ones are listed beside the mode, and each can be taken back. It isn't offered for anything outside the folder, keys, or
  wiping the project.
- **Full access** is a yes in a window of Spectra for desktop, for one project (`never_asks`) or for the whole computer
  (`full_access`). A web page can't give it. The page may ask for more than Balanced, and Bridge keeps to Balanced until
  that yes. A project on Careful asks whatever was agreed.
- **After a no** the same command is refused without another card until the person writes again. No answer isn't a no: the
  command doesn't run, the agent is told nobody could be asked, and it may ask again.

| | Stored as | Claude | Codex |
| --- | --- | --- | --- |
| Balanced or Custom | `edits` | `default`, and a hook asks Bridge before every tool | `untrusted`, sandbox `workspace-write`, with network |
| Careful | `ask` | the same; every change and command asks | the same |
| Full access | `edits`, and the yes on the computer | the same hook, which stops only what is always blocked | `untrusted`, sandbox `danger-full-access` |
| Plan only | `plan` | `plan` | `never`, sandbox `read-only`, told to plan |

These are set on every start and win over the person's own defaults, including a Codex set to full access. Limits to know:

- What a project's own program does once it runs can't be seen beforehand: `npm test` goes, whatever the test does.
- Codex runs readers it knows to be safe (`cat`, `ls`) without telling us. `.env` files are closed to it by its own
  sandbox, not by this list. A refusal reaches Codex as a no, without the reason.
- With Full access an agent is the same Windows user as Spectra. What names Spectra's data is refused, but a program
  written to hide what it opens can't be read beforehand.
- Full access given in the middle of a conversation opens closed files to Codex when that conversation is next opened.
- An older Spectra for desktop keeps to Balanced or Careful by the mode alone, and has no Full access for the whole
  computer. A much older one offers *Allow in this thread*, and has neither the list nor the project's switch.

### Security

- Folders come only from the computer's own window, never from a page on it as a path. A device that was let in may name one
  inside the person's home folder ([From another device](#from-another-device)). Refused: a drive, the home folder
  or anything above it, and system, program and key folders. The path is resolved before it is checked.
- Each request needs a session that belongs to the page's origin, like the rest of Bridge. The WebSocket needs a known
  origin, and the session in its first message.
- The page names a thread and a file in it. Paths that leave the folder are refused.
- A terminal starts only from the page's own session and origin, after the person agreed on the computer, once for each
  project, or from a device that was let in there. No agent can write to it: it isn't among the things a thread can reach.
- Requests from Codex that Spectra doesn't know are refused, not allowed. Requests from MCP servers for input are
  declined, so an MCP tool that needs a yes doesn't work here yet.
- A command is shown as it runs. Left out are only the computer's own shell around it, and a step into the project's own folder before it.
- Stopping ends the program and everything it started (on Windows, through a job object).

## Whose subscription, and what is allowed

Spectra starts the program the person installed and signed in to. It never reads, copies, keeps or sends their
tokens; signing in is the provider's own ([Signing in](#signing-in)). API keys in the person's environment are left
alone, and the model menu and the thread say so when one is being used, because it is billed differently. Read on 28 December 2026:

**OpenAI: not settled.** The app server is described as made for this: "Use it when you want a deep integration inside
your own product: authentication, conversation history, approvals, and streamed agent events". The same page says its
sign-in "has never been permitted for commercial or hosted services" and points to Sign in with ChatGPT, which has a
waitlist ([App Server](https://learn.chatgpt.com/docs/app-server)). A ChatGPT sign-in or an API key both work with local
Codex ([Authentication](https://learn.chatgpt.com/docs/auth)). Spectra says who it is in `clientInfo`. **Join the
waitlist before this is released.**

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

- One file's diff shows up to 400 KB; a step keeps about 60,000 characters.
- A folder without git has no Changes list and no separate copy; each edit still shows in the chat.
- A file opens up to 4 MB, and search gives 60 names. A terminal keeps its last 1 MB of output.
- A backup runs while the Code page is open in a browser on that computer, not otherwise.
- From another device, an app that needs its exact address (a sign-in that leads back to `localhost`) doesn't work, and one
  request may send up to 32 MB.

## Packages added

`portable-pty` 0.9 (MIT); `@xterm/xterm` 6 and `@xterm/addon-fit` (MIT), loaded when a terminal is first opened;
`@codemirror/merge` and `@codemirror/legacy-modes` (MIT).

## Next

1. **Online**: the same files on every device, open and editable from any of them. It needs syncing in both directions,
   with what happens when two computers, an agent and a browser change one file. The packs and the list of what is left out are
   ready for it. A project with a passwords file still runs only on its computer.
2. MCP tools that ask, as a card.
3. Claude's cloud, once following it is documented, with a clear question before anything is uploaded.
