/*
 * Settings' sections (docs/workspace/01-shell.md, "Settings"), each at
 * /settings/<id>. Plain data so the route can redirect old addresses on the
 * server before anything renders.
 */

export const SETTINGS_SECTIONS = [
  { id: "ai", label: "Spectra AI", icon: "agent" },
  { id: "permissions", label: "Permissions", icon: "shield" },
  { id: "writing", label: "Writing", icon: "edit" },
  { id: "day", label: "Your day", icon: "clock" },
  { id: "appearance", label: "Appearance", icon: "theme" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "storage", label: "Storage", icon: "devices" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

export function isSettingsSection(value: string): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((section) => section.id === value);
}

/** Where an old section's rows went. */
const MOVED: Record<string, SettingsSectionId> = {
  subscriptions: "ai",
  workbar: "appearance",
  privacy: "storage",
  general: "day",
  accessibility: "appearance",
};

/** The section an address names, old or new; undefined when it names none. */
export function settingsSectionFor(value: string | undefined): SettingsSectionId | undefined {
  if (!value) return undefined;
  return isSettingsSection(value) ? value : MOVED[value];
}

/**
 * Every setting a person can look for by name, with the section it sits in
 * and the words people use for it. Ctrl+K opens each at its place; a test
 * keeps the labels the same as the rows on the page.
 */
export const SETTING_ROWS: ReadonlyArray<{ label: string; section: SettingsSectionId; words?: readonly string[] }> = [
  { label: "Continue the current conversation", section: "ai", words: ["continuation", "thread"] },
  { label: "Open the thread when I send", section: "ai" },
  { label: "When Spectra asks something", section: "appearance", words: ["questions", "approvals", "seconds"] },
  { label: "When a chat finishes", section: "appearance", words: ["finished card", "seconds", "island"] },
  { label: "Your colour", section: "appearance", words: ["signature", "AI colour", "cursor"] },
  { label: "Keep finished threads in view", section: "ai" },
  { label: "Keep completed runs for", section: "ai" },
  { label: "When you ask for a change", section: "ai", words: ["suggest edits", "suggestions"] },
  { label: "Look ahead at your work", section: "ai", words: ["work ahead"] },
  { label: "Main model", section: "ai", words: ["default model", "default AI", "models", "codex", "claude", "chatgpt"] },
  { label: "Helpers", section: "ai", words: ["helper model", "worker", "models"] },
  { label: "Simple helpers", section: "ai", words: ["cheapest model", "simple worker", "models"] },
  { label: "When a limit is reached", section: "ai", words: ["fallback", "usage limit", "if it can't answer"] },
  { label: "Thinking", section: "ai", words: ["reasoning", "effort"] },
  { label: "Library", section: "permissions", words: ["permissions", "ask first", "allow", "may the AI"] },
  { label: "Calendar and tasks", section: "permissions", words: ["permissions", "ask first"] },
  { label: "Mail", section: "permissions", words: ["permissions", "ask first", "read my email"] },
  { label: "Connections and school", section: "permissions", words: ["permissions", "managebac"] },
  { label: "Files in your synced folders", section: "permissions", words: ["permissions", "desktop files"] },
  { label: "Spectra's settings", section: "permissions", words: ["permissions"] },
  { label: "Sharing and publishing", section: "permissions", words: ["permissions", "public link"] },
  { label: "Deleting for good", section: "permissions", words: ["permissions", "delete"] },
  { label: "Correct spelling", section: "writing", words: ["autocorrect", "spellcheck", "typos"] },
  { label: "Capitalise sentences", section: "writing", words: ["capitals", "capitalize"] },
  { label: "Quotes, dashes and symbols", section: "writing", words: ["punctuation", "smart quotes"] },
  { label: "Smart completion", section: "writing", words: ["autocomplete", "suggestions"] },
  { label: "Quick Chat suggestions", section: "writing" },
  { label: "Document suggestions", section: "writing" },
  { label: "Suggestion delay", section: "writing" },
  { label: "Start page", section: "day", words: ["open on", "landing"] },
  { label: "Clock", section: "day", words: ["time format", "12 hour", "24 hour"] },
  { label: "Morning brief", section: "day", words: ["daily brief", "summary"] },
  { label: "Wake-up time", section: "day", words: ["brief time"] },
  { label: "Theme", section: "appearance", words: ["dark mode", "light mode", "colours", "colors"] },
  { label: "Editor text", section: "appearance", words: ["font size", "text size", "bigger"] },
  { label: "Interface text", section: "appearance", words: ["font size", "text size"] },
  { label: "Contrast", section: "appearance" },
  { label: "Motion", section: "appearance", words: ["animations", "reduce motion"] },
  { label: "Reveal answers as they're written", section: "appearance", words: ["streaming"] },
  { label: "Shimmer on the line being written", section: "appearance" },
  { label: "The island when you aren't using it", section: "appearance", words: ["hide the island", "island"] },
  { label: "Where the island sits", section: "appearance", words: ["island position"] },
  { label: "Pressing a thread tab", section: "appearance", words: ["side panel"] },
  { label: "Always show thread tabs", section: "appearance", words: ["tabs"] },
  { label: "Always show focus", section: "appearance", words: ["focus ring", "keyboard"] },
  { label: "Restore the shipped layout", section: "appearance", words: ["workbar", "toolbar", "reset"] },
  { label: "Reminder time", section: "notifications", words: ["reminders", "nudge"] },
  { label: "Profile and passport", section: "storage", words: ["memory"] },
  { label: "Export personal context", section: "storage", words: ["download my data"] },
  { label: "Clear personal context", section: "storage", words: ["forget", "privacy"] },
];

/** A setting's own address: its section, with the row to bring into view. */
export function settingHref(label: string) {
  const row = SETTING_ROWS.find((entry) => entry.label === label);
  return `/settings/${row?.section ?? "ai"}?setting=${encodeURIComponent(label)}`;
}
