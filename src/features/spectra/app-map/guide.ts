import type { AppHelp, AppHint, AppIntro, AppTip, PageManifest } from "./types";

/*
 * How each page explains itself (08, "Every page explains itself"): the intro
 * shown the first time it opens, the questions in its help panel, and the
 * few open hints on key buttons. Kept beside the manifests and joined to them
 * in pages.ts, so a page and its help are one entry of the App Map.
 *
 * `picture` is a glyph name, or one of the kit's diagrams ("sync",
 * "connections"). `show` names actions the page places: Show me performs them.
 * Hints follow 08's table order; at most eight in the whole app.
 */

/** What appears only once something is open or picked, in the order it matters. */
export const TIPS: readonly AppTip[] = [
  { id: "tip.beside", at: ".pane-row--side .pane-tab:has([aria-selected='true'])", text: "Want more room? Drag this tab to the top row, or press full screen." },
  { id: "tip.tray", at: ".tray", text: "What you pick stays here while you look around." },
  { id: "tip.work", at: ".work-tab-slot", text: "Everything for this work is up here. Press one to open it." },
  { id: "tip.continue", at: ".unit-card .unit-card-foot button", text: "Goes back to where you stopped." },
];

type Guide = { intro?: AppIntro; help?: readonly AppHelp[]; hints?: readonly AppHint[] };

export const GUIDES: Readonly<Record<string, Guide>> = {
  home: {
    intro: {
      picture: "home",
      lines: ["Your day: what's due, your week, and what you were working on.", "Ask Spectra anything from the bar at the bottom of the screen."],
      show: ["conversation.send"],
    },
    help: [
      { question: "Where do I ask Spectra something?", answer: "In the bar at the bottom of every page. Press Ctrl J to jump to it.", show: ["conversation.send"] },
      { question: "Where did my conversation go?", answer: "Your recent threads are on Home. Ctrl Shift F finds any of them.", show: ["conversation.find_thread"] },
      { question: "How do I find something fast?", answer: "Press Ctrl K anywhere to find artifacts, pages and settings, or to ask Spectra.", show: ["work.search"] },
    ],
    hints: [
      { command: "work.search", text: "Find anything, or ask Spectra" },
      { command: "conversation.send", text: "Ask Spectra anything about your work" },
    ],
  },
  library: {
    intro: {
      picture: "library",
      key: "library.kinds",
      kinds: true,
      lines: ["Three things keep your Library in order."],
      show: ["work.create", "library.import"],
    },
    help: [
      { question: "Can one thing be in a folder and in a work?", answer: "Yes. It stays in its folder, and the work points to it. Removing a work never deletes what is in it." },
      { question: "What is the difference between Sync and Copy?", answer: "Sync keeps the file linked: changes go both ways. Copy makes a separate copy in Spectra that you change on its own.", show: ["library.import"] },
      { question: "How do I make something new?", answer: "New makes a document, flashcards, a quiz, slides and more, in the folder you are in.", show: ["work.create"] },
      { question: "Where do deleted things go?", answer: "To the Trash, for 30 days. Open it from the views at the top of the Library." },
      { question: "Where are things people sent me?", answer: "In the Shared view. A copy someone sent becomes yours when you edit it." },
    ],
    hints: [
      { command: "work.create", text: "Make a document, flashcards, a quiz and more" },
      { command: "library.import", text: "Bring in files you already have" },
    ],
  },
  "library.artifact": {
    help: [
      { question: "How do I share this?", answer: "Share sends a copy, or invites people to edit together. It stays inside your school.", show: ["sharing.change"] },
      { question: "Where is it saved?", answer: "The mark beside the title says where it is saved and whether it is synced." },
      { question: "Can I go back to an earlier version?", answer: "Yes. Save a version from More, and open its history from the same menu." },
    ],
    hints: [
      { command: "sharing.change", text: "Send a copy or edit together" },
      { command: "sharing.hand_in", text: "Hand it in when you're done" },
    ],
  },
  calendar: {
    intro: { picture: "calendar", lines: ["Your lessons, events and tasks, with your other calendars beside them."], show: ["calendar.add_event"] },
    help: [
      { question: "How do I add an event?", answer: "Press Add, or drag across the grid at the time you want.", show: ["calendar.add_event"] },
      { question: "Can I see my Google or Outlook calendar here?", answer: "Yes. Connect the account in Connections and its calendars appear as layers you can turn on and off." },
      { question: "Why can't I move a lesson?", answer: "Lessons come from your school's timetable. Moving a ManageBac task makes your own copy, so your teacher's stays as they set it." },
    ],
  },
  "calendar.tasks": {
    intro: { picture: "checklist", lines: ["Everything you have to do, from every list, in one place."], show: ["calendar.add_task"] },
    help: [
      { question: "How do I add a task?", answer: "Type it with when it is due, like \"Bio essay Friday\".", show: ["calendar.add_task"] },
      { question: "Where do my Google Tasks and To Do lists show?", answer: "Here, beside your own tasks, once the account is connected with Tasks ticked." },
    ],
  },
  mail: {
    intro: { picture: "mail", lines: ["Your email accounts in one inbox.", "Spectra sorts what matters to the top."], show: ["mail.write"] },
    help: [
      { question: "How do I write an email?", answer: "Press Write. You can undo a send for ten seconds after it goes.", show: ["mail.write"] },
      { question: "Which accounts show here?", answer: "Google and Microsoft accounts connected with Mail ticked. Change that in Connections." },
    ],
  },
  school: {
    intro: { picture: "school", lines: ["Your classes, timetable and ManageBac tasks."] },
    help: [
      { question: "How do I hide a class?", answer: "Untick it in Classes. Its things stay; it just stops showing." },
      { question: "When does ManageBac update?", answer: "Every few hours on its own. Sync now updates it straight away.", show: ["managebac.sync_now"] },
    ],
  },
  agents: {
    intro: { picture: "agents", lines: ["Agents are helpers made for one job, like marking or revising.", "Pick one, or make your own."], show: ["work.create"] },
    help: [
      { question: "How do I use an agent?", answer: "Open it and press Use. It answers in the bar at the bottom like Spectra does." },
      { question: "Can I make my own?", answer: "Yes. New starts one, and Spectra asks what it should do.", show: ["work.create"] },
    ],
  },
  connections: {
    intro: { picture: "connections", lines: ["Everything Spectra is connected to, and how each one is doing."], show: ["connections.connect"] },
    help: [
      { question: "How do I connect Google, Microsoft or Notion?", answer: "Press Connect and pick the account. You choose what Spectra may use from it.", show: ["connections.connect"] },
      { question: "What does a red line mean?", answer: "That connection needs you. Its card says what to do, with one button that fixes it." },
      { question: "Can I disconnect?", answer: "Yes, from the account's page. Things you copied into Spectra stay; synced files stop syncing." },
    ],
  },
  devices: {
    intro: { picture: "computer", lines: ["Spectra for desktop syncs folders on this computer and opens Word, Excel and PowerPoint files."], show: ["devices.pair"] },
    help: [
      { question: "How do I install Spectra for desktop?", answer: "Press Connect a computer, download it, and sign in. It pairs by itself.", show: ["devices.pair"] },
      { question: "How do I sync a folder?", answer: "Add one under Files. Everything in it, and what you add later, appears in the Library.", show: ["devices.add_folder"] },
    ],
  },
  profile: {
    intro: { picture: "memory", lines: ["What Spectra knows about you.", "Bring your memory from another AI, or correct any note."] },
    help: [
      { question: "How do I bring what ChatGPT knows about me?", answer: "Under Passport, copy the prompt into ChatGPT and paste its answer back. You check every note before it is saved." },
      { question: "How do I take my notes to another AI?", answer: "Copy for another AI gives you everything Spectra knows, ready to paste." },
      { question: "Can I remove a note?", answer: "Yes. Every note has Forget, and Undo brings it back." },
    ],
  },
  settings: {
    intro: { picture: "settings", lines: ["How Spectra looks, works and tells you about things."] },
    help: [
      { question: "How do I turn off notifications?", answer: "Under Notifications, each kind has its own switch." },
      { question: "Can I change the theme?", answer: "Yes, under Appearance, or from your account menu." },
    ],
  },
  admin: {
    intro: { picture: "people", lines: ["Your school's people, groups and usage."] },
    help: [
      { question: "How do I make a club leader?", answer: "Open the group under Groups and make them a leader. Leaders can set assignments in that group." },
      { question: "Can I see what a student writes?", answer: "No. Nobody watches anyone. Teachers see work only when it is sent or handed in." },
    ],
  },
  superadmin: {
    intro: { picture: "analytics", lines: ["Every school's costs, usage, speed and limits."] },
  },
};

/** A manifest with its guide joined. */
export function withGuide(page: PageManifest): PageManifest {
  const guide = GUIDES[page.id];
  return guide ? { ...page, ...guide } : page;
}
