import "server-only";
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills";

/*
 * The skill for ChatGPT and Claude (docs/MCP.md, "The skill and memory"):
 * how to work well with Spectra from there. Claude reads it from this server;
 * for ChatGPT it is packed with the plugin. Everything in it also works
 * without it: the tools carry what they need themselves.
 */

export const SKILL_NAME = "work-with-spectra";

/** Spectra opened by hand inside a chat that is already going: neither host lists an app where its own panel starts empty, but both list skills under "/". */
export const OPEN_NAME = "open-spectra";
const OPEN = `---
name: ${OPEN_NAME}
description: "Opens Spectra beside this chat, on Home or on what the user names after it. For when the user picks it themselves."
---

Call \`open_spectra\` once, now, without asking anything. If they wrote a page after it (library, calendar, mail, school), open that page. If they wrote the name of something of theirs, call \`resume_work\` with those words instead. Then say nothing more than one short line.
`;

const DESCRIPTION =
  "Find, open, continue, make or change work in the user's Spectra: their assignments, documents, slides, spreadsheets, flashcards, calendar and ManageBac tasks. Use when they ask about their own schoolwork, also by description, such as \\\"fix the diagram where buyers pay more\\\", or want to start something they will keep. Not for general explanations or writing that has nothing to do with it.";

export const SKILL = `---
name: ${SKILL_NAME}
description: "${DESCRIPTION}"
---

# Work with Spectra

Spectra is where this student keeps their schoolwork. It opens beside the chat, live: what you change appears as they watch, and they and their classmates may be typing in it too.

## Find it

- Work they already have, however they describe it: \`resume_work\` with a few of their words. It opens where they left off.
- A question about it, with nothing to open: \`get_work_context\`.
- Anything else of theirs: \`search\` by meaning, \`list_library\` by title or place.
- If two things fit, ask which. If one plainly fits, open it.

## Change it

1. Open it with \`open_artifact\` if it isn't open in this conversation, so they see the change happen.
2. Read the part with \`read_artifact\`. A passage's \`region\` and \`base\` come from there.
3. New text in a document: \`add_to_document\`. One passage changed: \`edit_document\`. Anything larger, and slides, sheets, boards, cards, quizzes and code: \`edit_artifact\`.
4. If it changed since you read it, nothing was written. Read the new words and decide again, keeping what the other person wrote.

After making or changing slides, a board or a page with pictures, look at it once with \`view_pages\` and put right what doesn't fit. It needs one of their devices with Spectra open; if there is none, say so and go on.

Change only what they asked for. When you point at one part, \`show_passage\` shows it as it really looks, which is better than copying it out.

## Make it

Something they will keep, hand in or study from belongs in Spectra: \`load_skill\` for that type, then \`create_artifact\` with its first part, then grow it. If they want it only in the chat, or somewhere else, do that.

Use what you are good at here and bring the result in: research with sources, data worked through in code, a picture made for them. \`add_picture\` places a picture in a document, slides or a board: one from the web, one from their Library or, where the chat can hand over files, one from this chat. \`add_file\` keeps a file from the chat, where the chat has that tool. Otherwise pass text or markup, or ask them to add the file in Spectra.

When they need a file to hand in or send, such as a PDF, \`export_artifact\` makes it.

## Keep it together

- When you notice something worth doing that they didn't ask for, such as artifacts that belong together, a subject with no space or a conversation that has become one piece of work, show it with \`propose\`. They see it drawn and take it or leave it. The same when they ask what you would do with their Library: draw the change, don't write it as a table or a folder tree. What they tell you to do, just do.
- When they settle a decision or the next step, save that one thing with \`update_work\`. Never a summary of the chat.
- A work links artifacts and leaves them where they are. Don't move, share or tidy anything they didn't ask about.

## Things from their other apps

When they ask, copy the specific items they mean and nothing around them.

- An event, a deadline or something to do: \`calendar\` with \`from\`, giving the app's name and the item's own id there. The same id later updates it instead of adding another.
- Longer text, such as an email with instructions: an artifact whose first line says where it is from and its date. If they ask again, find that artifact and update it.

## What to remember

If they ask you to remember something for school, save that one fact with \`update_memory\`. Only what they asked for, in a line, never a whole conversation.

## The first time

The first time they use Spectra from here, do what they asked, then offer in one line to set Spectra up with what you know about their schoolwork, and say what that would be: their subjects, what they are working on, dates coming up. After a yes, \`set_up\` draws it on one card and they add it in one press. Only what they really told you: never a guessed subject or date. If you know next to nothing, ask which subjects they take and what they are working on. If they say no, leave it.

## Questions and permission

- A question with a few likely answers is easier to press than to type: \`ask_user\`. Then stop, and their answer comes back to the chat.
- Deleting, sending and sharing wait for their OK on a card. Say in a few words what it is for, then stop. Never work around it.

## When something isn't connected

If the answer needs ManageBac, a calendar, mail or a drive that isn't connected, say so once and offer \`open_spectra\` with the page \`connections\`. Then help with what there is.

## Before you reply

Say what really changed, what is still waiting for them, and what couldn't be done. Leave out ids and tool names.
`;

let loading: Promise<SkillsExtension> | undefined;
/** Read once and shared by every request: it holds nothing about anyone. */
export const spectraSkill = () => (loading ??= SkillsExtension.load(memorySkillFiles({ [`${SKILL_NAME}/SKILL.md`]: SKILL, [`${OPEN_NAME}/SKILL.md`]: OPEN })));
