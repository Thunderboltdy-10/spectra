/*
 * Where Spectra's cursor goes for each thing Spectra AI can do
 * (docs/workspace/07-ai.md, "Every action has a place"). The AI acts through
 * the server; this says which control a person would have pressed for the same
 * thing, so the cursor presses it. Every command the AI reaches is here: with
 * its place, or with why there is nothing to press. The coverage test fails
 * for one that has neither.
 *
 * Plain data and small functions: the server names the step (hand-step.ts),
 * the page plays it (hand/play.ts), the tests read it.
 */

/** One step of the AI, as the cursor needs it. Sent with the step, before it takes effect. */
export type HandStep = {
  /** The catalog command it runs. */
  command: string;
  /** What it acts on: an artifact, folder, event, thread, device, by id. */
  target?: string;
  /** Where that goes: the folder a move ends in. */
  to?: string;
  /** The way of doing it, when a command has several: "rename", "pin". */
  way?: string;
  /** Settings: the row, and the choice pressed in it. */
  setting?: string;
  choice?: string;
  /** What is made: its name, as it is typed, and which kind of thing it is ("document", "folder"). */
  name?: string;
  kind?: string;
  /** When: an event's start and end, in the person's own time ("2026-10-06T09:00"). */
  at?: string;
  until?: string;
};

/** Something to press. Tried in order; one that is not on screen is passed over. */
export type HandPress =
  /** The object's own row, card or block. */
  | { on: "object" }
  /** Its menu, and the item in it (by id, from OBJECT_MENUS); the object itself while its menu can't be opened. */
  | { on: "menu"; item: string }
  /** Where a move ends. */
  | { on: "to" }
  /** A control, by its command or by the words on it. */
  | { on: "control"; command?: string; words?: readonly string[] }
  /** A setting's row and its choice. */
  | { on: "setting" }
  | { on: "section"; id: string };

export type HandPlace = {
  /** The page it is on (a follow key), or the artifact named by the step. */
  page: string;
  press: readonly HandPress[];
};

/** Nothing to press: why. */
export type Behind = { behind: string };

const object: HandPress = { on: "object" };
const menu = (item: string): HandPress => ({ on: "menu", item });
const control = (command?: string, ...words: string[]): HandPress => ({ on: "control", ...(command ? { command } : {}), ...(words.length ? { words } : {}) });
const section = (id: string): HandPress => ({ on: "section", id });
const at = (page: string, ...press: HandPress[]): HandPlace => ({ page, press });
const behind = (reason: string): Behind => ({ behind: reason });

const READS = "It only reads; nothing on a page changes.";
const IN_THE_RAIL = "It shows at the foot of the sidebar, on every page, as soon as it is done.";
const IN_REPLY = "It shows in the conversation, where the person already is.";
const AGENT_WORKSHOP = (...words: string[]) => at("agents", control(undefined, ...words), object);

/** Commands whose way decides the place. */
const WAYS: Record<string, Record<string, HandPlace>> = {
  "library.organize": {
    create_folder: at("library", control("work.create")),
    create_workspace: at("library", control("work.create")),
    rename: at("library", menu("rename")),
    move: at("library", object, { on: "to" }),
    link: at("library", menu("also-show-in"), { on: "to" }),
    pin: at("library", menu("favorite")),
    unpin: at("library", menu("favorite")),
  },
  "tray.manage": {
    clear: at("library", control(undefined, "Clear the tray")),
    open: at("library", control(undefined, "Open side by side", "What is picked")),
    remove: at("library", object),
  },
  "works.manage": {
    start: at("library", control(undefined, "New work"), section("in-progress")),
    delete: at("library", object),
  },
  "sharing.change": { workspace: at("library", menu("share")), folder: at("library", menu("share")), work: at("library", menu("share")) },
};

export const HAND_PLACES: Record<string, HandPlace | Behind> = {
  "conversation.find_thread": behind(READS),
  "conversation.manage": at("thread", object),
  "conversation.model": behind("The chat says it itself: a line where the new one takes over."),
  "conversation.continuation": at("settings", { on: "setting" }),
  "conversation.undo_previous_run": behind("What it puts back shows where it was; there is no one control for it."),

  "work.create": at("library", control("work.create")),
  "work.edit": behind("The open editor plays the edit itself, on the real words, cells and shapes."),
  "work.add_picture": behind("The open editor shows the picture arrive where it goes."),
  "work.read": behind(READS),
  "work.search": behind(READS),
  "work.insert_reference": at("artifact", control(undefined, "Insert", "Embed an artifact")),
  "work.embeds": behind(READS),
  "work.manage_embed": at("artifact", object),
  "work.show_in_reply": behind(IN_REPLY),
  "work.save_version": at("artifact", control(undefined, "Version history", "History", "More")),
  "work.history": behind(READS),
  "work.restore_version": at("artifact", control(undefined, "Version history", "History", "More")),
  "work.publish_runtime": at("artifact", control(undefined, "Publish", "Publish again", "Update the live build")),

  "library.organize": at("library", object),
  "library.pin": at("library", menu("favorite")),
  "library.workspaces": at("library", control("work.create")),
  "library.propose": behind("It is a suggestion the person answers on its own card; nothing moves until then."),
  "library.export": at("library", menu("export")),
  "library.trash": at("library", menu("delete")),
  "library.restore": at("library", menu("restore")),
  "library.sync_policy": at("library", menu("sync-settings")),
  "tray.manage": at("library", menu("tray")),
  "works.open": at("library", object, section("in-progress")),
  "works.manage": at("library", object, section("in-progress")),

  "comments.add": at("artifact", control(undefined, "Comments")),
  "comments.read": behind(READS),
  "comments.manage": at("artifact", control(undefined, "Comments")),

  "settings.change": at("settings", { on: "setting" }),
  "settings.models": at("settings", { on: "setting" }),

  "mail.write": at("mail", control("mail.write", "New email")),
  "mail.send": at("mail", control(undefined, "Send")),
  "mail.organize": at("mail", object),

  "calendar.add_event": at("calendar", control("calendar.add_event", "Add")),
  "calendar.schedule_task": at("calendar", object, section("grid")),
  "calendar.move_block": at("calendar", object),
  "calendar.resize_block": at("calendar", object),
  "calendar.complete_block": at("calendar", object),
  "calendar.remove_event": at("calendar", menu("delete")),
  "calendar.change_outside": at("calendar", object),
  "calendar.remove_outside": at("calendar", object),
  "calendar.add_task": at("tasks", control("calendar.add_task", "Add a task")),
  "calendar.complete_task": at("tasks", object),
  "calendar.edit_item": at("calendar", object),
  "calendar.make_plan": at("calendar", object),
  "calendar.show_calendars": at("calendar", control(undefined, "Calendars")),

  "schedules.make": behind(IN_THE_RAIL),
  "schedules.change": behind(IN_THE_RAIL),
  "schedules.run": behind(IN_THE_RAIL),
  "schedules.delete": behind(IN_THE_RAIL),

  "devices.status": behind(READS),
  "devices.list_names": behind(READS),
  "devices.bring_in": at("library", control("library.import", "Add")),
  "devices.pair": at("devices", control("devices.pair", "Connect this computer")),
  "devices.add_folder": at("devices", control("devices.add_folder", "Add a folder or file")),
  "devices.add_files": at("devices", control("devices.add_files", "Add a folder or file")),
  "devices.retry_folder": at("devices", object, control(undefined, "Try again")),
  "devices.pause_folder": at("devices", object),
  "devices.remove_folder": at("devices", object),
  "devices.folder_new_files": at("devices", object),
  "devices.link_folders": at("devices", object),
  "devices.pause": at("devices", object, control(undefined, "Pause")),
  "devices.show_logs": at("devices", control(undefined, "Show logs")),
  "devices.update": at("devices", control(undefined, "Update", "Update now")),
  "devices.remove": at("devices", object),
  "devices.sync_now": at("devices", control("devices.sync_now", "Sync now")),
  "connections.cloud_sync_now": at("artifact", control(undefined, "Sync now")),

  "sharing.change": at("artifact", control("sharing.change", "Share")),
  "sharing.invitations": behind(READS),
  "sharing.respond": at("library", object, section("shared")),
  "sharing.read": behind(READS),
  "sharing.shared_with_me": at("library", object, section("shared")),
  "sharing.read_shared_with_me": behind(READS),
  "sharing.places": at("library", object),
  "sharing.withdraw_invitation": at("artifact", control("sharing.change", "Share")),
  "sharing.exceptions": at("artifact", control("sharing.change", "Share")),
  "sharing.public_link": at("artifact", control("sharing.change", "Share")),

  "managebac.sync": at("school", control("managebac.sync_now", "Sync now")),
  "managebac.sync_now": at("school", control("managebac.sync_now", "Sync now")),
  "managebac.school_task": at("school", object),
  "managebac.select_classes": at("school", object, control(undefined, "Classes")),
  "managebac.import_resource": at("school", object),
  "managebac.class_workspaces": at("library", object, section("contents")),
  "managebac.sync_preferences": at("school", control(undefined, "Connection", "What syncs")),

  "memory.remember": at("profile", control(undefined, "Tell Spectra something to remember"), control("memory.remember")),
  "memory.forget": at("profile", object),

  "agents.use": behind("The specialist joins the conversation, and its name shows there."),
  "agents.releases": behind(READS),
  "agents.release": AGENT_WORKSHOP("Share", "Use it just for me for now"),
  "agents.checks": AGENT_WORKSHOP("Try it"),
  "agents.bench_run": AGENT_WORKSHOP("Try it"),
  "agents.bench_read": behind(READS),
  "agents.bench_save_test": AGENT_WORKSHOP("Try it"),
  "agents.bench_remove_test": AGENT_WORKSHOP("Try it"),
  "agents.compile": AGENT_WORKSHOP("Teach it more"),
  "agents.approve_skills": AGENT_WORKSHOP("Teach it more"),
};

const OPENS = "navigation.open_";

/** The page a navigation command opens, as a follow key. */
const openedPage = (command: string) => (command.startsWith(OPENS) ? command.slice(OPENS.length).replace(/^work$/, "artifact") : null);

/** Where the cursor goes for a step: its place, or null when it happens behind the scenes. */
export function handPlace(step: HandStep): HandPlace | null {
  const page = openedPage(step.command);
  // Opening a page is the way there itself: the person who watches is taken, nobody else is.
  if (page) return { page, press: step.target && page !== "artifact" ? [object] : [] };
  const place = (step.way ? WAYS[step.command]?.[step.way] : undefined) ?? HAND_PLACES[step.command];
  return place && !("behind" in place) ? place : null;
}

/** Whether a command has its place, or a written reason for having none. */
export const hasHandPlace = (command: string) => openedPage(command) !== null || command in HAND_PLACES;

/** The setting behind a preference and the words of each choice, as Settings shows them. */
type SettingPlace = { row: string; choices?: Record<string, string> };
export const SETTING_PLACES: Record<string, SettingPlace> = {
  "appearance.theme": { row: "Theme", choices: { system: "System", light: "Light", dark: "Dark" } },
  "appearance.editorTextScale": { row: "Editor text", choices: { small: "Small", default: "Default", large: "Large", extra_large: "Extra large" } },
  "appearance.interfaceTextScale": { row: "Interface text", choices: { default: "Default", large: "Large" } },
  "appearance.contrast": { row: "Contrast", choices: { standard: "Standard", high: "High" } },
  "appearance.motionLevel": { row: "Motion", choices: { full: "Full", reduced: "Reduced", none: "None" } },
  "appearance.reducedMotion": { row: "Motion", choices: { true: "Reduced", false: "Full" } },
  "appearance.streamingReveal": { row: "Reveal answers as they're written" },
  "appearance.activeTailShimmer": { row: "Shimmer on the line being written" },
  "accessibility.alwaysVisibleFocus": { row: "Always show focus" },
  "accessibility.highContrast": { row: "Contrast", choices: { true: "High", false: "Standard" } },
  "accessibility.reducedMotion": { row: "Motion", choices: { true: "Reduced", false: "Full" } },
  "general.startPage": { row: "Start page" },
  "general.timeFormat": { row: "Clock", choices: { locale: "As this device writes it", "12_hour": "12 hours (2:30 PM)", "24_hour": "24 hours (14:30)" } },
  "notifications.reminderTime": { row: "Reminder time" },
  "notifications.dailyBrief": { row: "Morning brief" },
  "notifications.dailyBriefTime": { row: "Wake-up time" },
  "ai.continueCurrentConversation": { row: "Continue the current conversation" },
  "ai.openConversationAfterSend": { row: "Open the thread when I send" },
  "ai.signature": { row: "Your colour", choices: { auto: "Given by your account", violet: "Violet", blue: "Blue", teal: "Teal", green: "Green", olive: "Olive", amber: "Amber", coral: "Coral", pink: "Pink" } },
  "ai.islandFinished": { row: "When a chat finishes", choices: { 5: "For 5 seconds", 10: "For 10 seconds", 15: "For 15 seconds", 30: "For 30 seconds", 60: "For a minute", stay: "Until I put it away", never: "Never" } },
  "ai.islandQuestions": { row: "When Spectra asks something", choices: { 5: "For 5 seconds", 10: "For 10 seconds", 15: "For 15 seconds", 30: "For 30 seconds", 60: "For a minute", stay: "Until I put it away", never: "Never" } },
  "ai.retainCompletedRunTabs": { row: "Keep finished threads in view" },
  "ai.completedRunRetentionMinutes": { row: "Keep completed runs for", choices: { 15: "15 minutes", 30: "30 minutes", 60: "1 hour", 240: "4 hours" } },
  "ai.suggestEdits": { row: "When you ask for a change", choices: { true: "Suggest it first", false: "Make the edit" } },
  "ai.prepareWork": { row: "Look ahead at your work" },
  "ai.models.main": { row: "Main model" },
  "ai.models.helpers": { row: "Helpers" },
  "ai.models.simple": { row: "Simple helpers" },
  "ai.models.atLimit": { row: "When a limit is reached" },
  "ai.thinking": { row: "Thinking", choices: { low: "Low", medium: "Medium", high: "High" } },
  "ai.islandTabOpens": { row: "Pressing a thread tab", choices: { side: "Opens it beside the page", card: "Keeps it over the island" } },
  "ai.islandWake": { row: "The island when you aren't using it", choices: { prism: "Stays up", icon: "Folds into Spectra's icon", edge: "Hides until I reach for it" } },
  "ai.islandCentre": { row: "Where the island sits", choices: { page: "Middle of the page", screen: "Middle of the screen" } },
  "ai.islandTabsAlwaysShown": { row: "Always show thread tabs" },
  "writing.autocorrect": { row: "Correct spelling" },
  "writing.autocorrectCapitals": { row: "Capitalise sentences" },
  "writing.autocorrectPunctuation": { row: "Quotes, dashes and symbols" },
  "writing.smartCompletion": { row: "Smart completion" },
  "writing.quickChatSuggestions": { row: "Quick Chat suggestions" },
  "writing.longFormSuggestions": { row: "Document suggestions" },
  "writing.delayMs": { row: "Suggestion delay" },
};

/** The first setting a patch changes that has a row on the page. */
export function settingOf(patch: unknown): { setting: string; choice?: string } | null {
  if (!patch || typeof patch !== "object") return null;
  for (const [group, values] of Object.entries(patch as Record<string, unknown>)) {
    if (!values || typeof values !== "object") continue;
    for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
      // The models are one setting with a row for each of its parts.
      const part = value && typeof value === "object" ? Object.keys(value)[0] : undefined;
      const place = SETTING_PLACES[`${group}.${key}${key === "models" && part ? `.${part}` : ""}`];
      if (!place) continue;
      const choice = place.choices?.[String(value)];
      return { setting: place.row, ...(choice ? { choice } : {}) };
    }
  }
  return null;
}
