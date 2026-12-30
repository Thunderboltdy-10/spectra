# Proposals

A proposal is something Spectra would make or tidy, drawn before it exists: a space, folders, a move, new names or a
work. The person sees it as it would look, with **Accept** and **Decline**. Nothing changes until they accept.

## Which suggestion is which

Five things in Spectra suggest something. They stay apart.

| What | Where | What a press does |
| --- | --- | --- |
| **The day's moves** | Home, from the morning brief ([HOME.md](HOME.md)) | Opens or asks for something to do today |
| **Other ideas** | A work's card and page ([WORK.md](WORK.md)) | Goes on with that work in another way |
| **Next steps** | Under a reply | Sends the next message |
| **A proposal** | Under a reply, on Home, in the Library, in ChatGPT and Claude | Changes how the Library is arranged, or starts a work |
| **Set up from ChatGPT or Claude** | In the chat, the first time Spectra is used there; on Home until answered | Adds everything ticked at once: subjects, works, dates, and what to remember |

A question ([MCP.md](../MCP.md#questions-people-answer-in-place)) is none of these: the assistant needs the answer to go on.

## When Spectra proposes

- On its own initiative only: things said or seen to belong together, a subject with no space, a conversation that has
  become one piece of work. It answers what was asked, and the drawing sits under the answer.
- Asked for its view ("my Library is messy, what would you do?"), it draws the change instead of writing a table or a folder tree.
- **Told to, it does the thing.** "Make a folder for these" makes the folder. A proposal is never a way to ask
  permission, and nothing here adds an approval to anything.
- Without a conversation, Spectra also looks by itself, asking no model:
  - **One piece of work.** Once a day: a document worked on lately with at least two more things about the same matter.
  - **Sorting.** Every few hours at most, and only when something came in: where what lies loose at the top of the Library
    or in General belongs. First by its own name, then by what it is about: most of what is closest in meaning already
    shares a place (`shared/placement.ts`, the same rules the Add sheet uses). One card can send things to several places,
    and make a space for three or more things of a subject that has none. A folder is only sorted while it is new.
  - **When something new comes in**, below. This one asks a small model, and only when there is something it hasn't read.
  - One of each can wait at a time. The first two only look while the person is in Spectra. None ever fills a space that shows new
    things to others or puts what syncs one way inside a folder that syncs another.

## When something new comes in

An account connected, folders brought in, a memory pasted from another AI, classes from ManageBac, a change in the calendar: each
can hold work worth having ready. Spectra looks through it by itself, with Spectra open or not.

- **One look** reads what is there already (spaces, works, what was turned down), the school's tasks, the calendar's dates,
  the titles of their artifacts and their memory, and asks the small daily model once which works and spaces are worth having
  (`shared/context-look.ts`, `proposals/look-server.ts`).
- **Few, and never twice.** It runs through the background queue ([06-data.md](../workspace/06-data.md#background-work)): 20 seconds
  after the burst ends, or shortly before they usually come when only the calendar changed. It offers two works at most, each a card of
  its own on Home that says why, and three wait at a time. The same news isn't read again, and what they have, had or turned down
  isn't offered under another name (`sameWork`).
- **Kept true.** A suggestion goes away when what it was for does: the event was taken off the calendar, its day passed, or the memory
  says it is done. One whose day moved comes back with the new day. The model has to point at the words that show it, so one that
  still fits never disappears.
- **What is worth a work**: it has an end and takes more than one sitting. Not homework for tomorrow, not a whole subject. One that would
  hold nearly everything in a space is left out, unless the space is new or small and that work really is the one thing in it.
- **In Setup** there is one look, at everything at once, for up to six works. With **Set it all up for me** on (it is, to begin with)
  they are made; with it off they wait on one card on Home, **Ready from what you brought in**. School and memory have a switch each.
- **While they use Spectra**, the AI itself notices when what they are doing has become a work, and proposes it under its reply.
- It never delays anything, and a look that fails says nothing.

## Put it all in order

Asked to ("sort all this out"), Spectra makes one proposal: up to eight works at once, each with its
pieces, due day and next step, and under them where everything else goes. **Leave it out** drops one work, **Add it all**
does the rest, and Undo takes it all back for as long as the tab is open.

## The first time in ChatGPT or Claude

An assistant that has known the student for a year should not wait for them to add things one by one. The first time Spectra
is used there, it offers to set Spectra up. One yes draws a card with everything on it, and one press adds it.

**What is on it**

- Their **subjects**, as the spaces they would be. What they are **working on**, as works with a due day. What is
  **coming up**: tests, deadlines, activities. A few lines to **remember** about them.
- Schoolwork only, and only what the assistant already knows from its memory and this chat. It never invents a date and never
  adds anything that isn't on the card.
- What is in Spectra already is left out: a class from ManageBac, a space of the same name, a work or a date with the same
  title. When nothing is left there is no card.

**When it shows**

- After the first thing they asked for is done, the assistant offers in one line and says what it would bring. It never delays or replaces the answer.
- **Nothing it knows leaves the chat before a yes.** What ChatGPT or Claude remembers was told to them, not to Spectra. So no
  tool result or description asks for it to be sent quietly, and the first try, which did, was rightly flagged by ChatGPT.
- Offered on two visits per assistant at most, and connecting again doesn't start that over.
- If it knows next to nothing, it asks which subjects they take and what they are working on, and draws the card from the answer.
- Whenever they ask ("set up my Spectra"), and from **Set up with ChatGPT** on Home beside the chat, which stays until the
  first card was drawn or they put it away.
- **Not now** adds nothing, and Spectra keeps nothing of what was on the card. Asking for it still works.

**How it is answered**

- Everything starts in. Press anything to leave it out. **Add to Spectra** adds the rest at once, and leaves one line with
  **Open** and **Undo**. Undo takes back only what the person hasn't built on.
- The chat may ask its own permission before it shares the details. That is right, and Spectra never tries to avoid it.
- It is not the Passport. That one brings a long memory over by hand, note by note. This one adds things to the
  Library and Calendar, with a few lines of memory beside them. Neither needs the other.

## What the person sees

- The place as it would be, with a dashed edge, what goes in it and where each thing comes from. New folders sit inside the
  space they would be in. Resting on Accept fills it in.
- Sorting into several places that exist already draws a row each: the place as a label, and what would go in it.
- What stands out of a suggestion, and the arrow at the end of an item, opens that artifact beside the page.
- Press an item to leave it out, or write another name over the suggested one, before accepting.
- The first is drawn whole. Others are one line that says what it would do: "New folder: Labs", "Sort 6 items in your
  Library".
- An answer leaves one line behind with **Open** and **Undo**. The same proposal shows everywhere at once, and answering it in one
  place settles it in the others.
- In words works too: "yes, do that" accepts it.

| Where | Which ones |
| --- | --- |
| Under a reply | The ones that reply made |
| Home, among the works | All that wait |
| The Library (Cards) | Among what they would be: a work with the works, a space with the spaces, a folder or some sorting with the folders of the place it is about |
| An artifact's About | The ones about that artifact, as a line with its answer; a dot on About says one waits |
| ChatGPT and Claude | The one just proposed, in the chat |

A suggestion stands in the same grid as the things it would join, the same size, with a dashed edge and its answer on
it (`proposals/suggestion-card.tsx`). There is no section of its own for suggestions. A press on it shows all of it, where
parts can be left out or renamed. After an answer a short line at the side offers Open and Undo. "Suggested", with
Spectra's mark, sits on the edge of its front: the same label on a work, a folder and a space.

## One on top of another

- A proposal can build on one that still waits: a Labs folder inside a space that isn't there yet. It draws both and says
  so, and accepting it accepts the one under it.
- Declining the one under it hides those above. Undo brings all of them back.
- When a newer one replaces an older one, those above it now stand on the newer.
- A place with that name that exists already is used, never made twice.
- What was moved, renamed or deleted since is left alone. When nothing is left, the proposal goes away.
- A declined one never returns from the same things.

## Limits

8 new places, 60 moves and 12 names in one. A first setup holds up to 12 subjects, 8 works, 16 dates and 8 lines to remember. 6 wait at a time (the oldest gives way) and the last 40 are remembered.

## Where it lives

- `convex/proposalSchema.ts`, `convex/proposals.ts`: one table, `proposals`, holding the steps. What a proposal looks like, what it
  builds on and whether anything is left of it are worked out when it is read, so they can't go stale. `shared/proposals.ts` has the limits.
- The AI's tool is `propose` (`ai/harness/tools/app.ts`), and the same in ChatGPT and Claude (`assistants/tools.ts`). Offering counts
  as reading; accepting and declining count as changes, and only the person's own words may cause them.
- `src/features/spectra/proposals/`: the card, the rows and the lines an answer leaves. The view in the chats draws the same card.
- The first setup is a proposal of its own kind (`source: "setup"`, drawn by `proposals/setup-card.tsx`), so waiting, Accept, Undo and
  Home come with it. The assistant's tool is `set_up` (`assistants/mcp.ts`); whether it is still due is kept on the connection
  (`assistantGrants`: `setUpAt`, `setUpAsks`) and passes on to the next one for the same assistant.
- Tests: `convex/proposals.test.ts`.
