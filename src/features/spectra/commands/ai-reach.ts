/*
 * Every user-facing action in Spectra, registered once, with how Spectra AI
 * reaches it.
 *
 * - A "tool" action runs through a harness tool, the same server path the
 *   user's own control uses. The AI can find it with find_commands and run it
 *   with run_command; most also have a first-class tool.
 * - A "user" action is only the user's, with the reason written down.
 *
 * Buttons, menus and the command bar run the `app.*` commands in
 * app-registry.ts. Each one names its action here through `ui`, and the AI
 * authority the bar shows comes from this file. The parity tests fail when
 * an app command, an artifact capability or a public Convex mutation or
 * action has no entry here and no written reason.
 *
 * Nothing here imports React or the harness, so the server, the client and
 * the tests share it.
 */

import { FOLLOW_COMMANDS } from "../app-map";
import type { PermissionArea } from "../settings/schema/ai-permissions";

export const COMMAND_AREAS = [
  "navigation",
  "conversation",
  "work",
  "library",
  "tray",
  "works",
  "comments",
  "settings",
  "permissions",
  "calendar",
  "mail",
  "reminders",
  "schedules",
  "devices",
  "connections",
  "sharing",
  "managebac",
  "memory",
  "agents",
  "study",
  "school",
] as const;

export type CommandArea = (typeof COMMAND_AREAS)[number];

export type AiReach =
  | {
      kind: "tool";
      /** The harness tool that runs it. */
      tool: string;
      /** Arguments run_command fixes for this action, such as a tool's action. */
      fixed?: Record<string, unknown>;
      /** The server application command the tool sends, when it sends one. */
      appCommand?: string;
      /** Arguments that run it, for find_commands and the parity test. */
      example?: Record<string, unknown>;
    }
  | {
      kind: "user";
      reason: string;
    };

export type CatalogCommand = {
  id: string;
  area: CommandArea;
  title: string;
  /** What it does, in the user's words. find_commands searches this. */
  description: string;
  /** Other words people use for it. */
  keywords?: readonly string[];
  /** App commands (buttons, menus, the command bar) that run this action. */
  ui?: readonly `app.${string}`[];
  /** Public Convex functions behind it: "module:fn", or "module:*" for a whole module. */
  server?: readonly string[];
  reach: AiReach;
};

const tool = (name: string, extra: Omit<Extract<AiReach, { kind: "tool" }>, "kind" | "tool"> = {}): AiReach => ({
  kind: "tool",
  tool: name,
  ...extra,
});
const user = (reason: string): AiReach => ({ kind: "user", reason });

const PERMISSION_REASON =
  "It changes what Spectra AI may do. Only the user changes that, in Settings, so the AI can never grant itself more.";

export const COMMAND_CATALOG: readonly CatalogCommand[] = [
  // Navigation: one action per destination in the App Map.
  ...FOLLOW_COMMANDS.map((entry): CatalogCommand => ({
    id: entry.id,
    area: "navigation",
    title: entry.title,
    description: entry.description,
    keywords: entry.keywords,
    ...(entry.ui.length ? { ui: entry.ui } : {}),
    reach: tool("open_in_spectra", { fixed: { destination: entry.key }, appCommand: "navigate_spectra", example: entry.example }),
  })),

  // Conversation
  {
    id: "conversation.find_thread",
    area: "conversation",
    title: "Find a past conversation",
    description: "Find an earlier chat by what was said and read it.",
    keywords: ["thread", "history", "earlier", "last time", "chat"],
    ui: ["app.run.open-conversation"],
    server: ["semantic:searchThreads"],
    reach: tool("read_thread", { example: { query: "photosynthesis" } }),
  },
  {
    id: "conversation.send",
    area: "conversation",
    title: "Send a message",
    description: "Send Spectra a message, start a new chat or pick a suggested reply.",
    ui: ["app.chat.new"],
    server: ["spectraRuns:beginRun", "spectraThreads:create", "spectraThreads:appendMessage", "spectraThreads:selectMessageChoice"],
    reach: user("The user's message is what starts Spectra; Spectra replies inside the conversation it was asked in."),
  },
  {
    id: "conversation.manage",
    area: "conversation",
    title: "Rename or tidy a conversation",
    description: "Rename, pin, archive or restore a conversation in the chat list.",
    keywords: ["title", "chat", "archive", "pin"],
    server: ["spectraThreads:update"],
    reach: tool("manage_conversation", { appCommand: "manage_conversation", example: { title: "Biology revision" } }),
  },
  {
    id: "conversation.model",
    area: "conversation",
    title: "Change the AI model of this chat",
    description: "Change the model of this chat, of its helpers or of its simple helpers, from the next message on: model by name, thinking?, for?: chat, helpers or simple.",
    keywords: ["model", "opus", "sonnet", "haiku", "chatgpt", "claude", "thinking level", "switch ai"],
    server: ["spectraThreads:setModels"],
    reach: tool("models", { fixed: { action: "use" }, example: { model: "Haiku" } }),
  },
  {
    id: "conversation.result_cards",
    area: "conversation",
    title: "Hide or keep result cards",
    description: "Hide, keep or switch between the result cards and tabs under a reply.",
    server: ["spectraRuns:hideTab", "spectraRuns:selectTab", "spectraRuns:hideResultCard", "spectraRuns:keepResultCard"],
    reach: user("These arrange what the user is looking at under a reply while they read it. Spectra's work is the same either way; the artifact itself stays in the library."),
  },
  {
    id: "conversation.continuation",
    area: "conversation",
    title: "Continue the current conversation",
    description: "Choose whether new messages continue the current conversation or start a new one. Pass {patch: {ai: {continueCurrentConversation: true or false}}}.",
    keywords: ["new chat", "keep going", "same thread"],
    ui: ["app.chat.continue", "app.settings.toggle-continuation"],
    reach: tool("change_settings", { appCommand: "change_spectra_settings", example: { patch: { ai: { continueCurrentConversation: true } } } }),
  },
  {
    id: "conversation.stop",
    area: "conversation",
    title: "Stop Spectra",
    description: "Stop the run in progress.",
    ui: ["app.run.stop"],
    server: ["spectraRuns:stopRun"],
    reach: user("Stop is the user's control over Spectra. Spectra ends its own turn by replying."),
  },
  {
    id: "conversation.stop_following",
    area: "conversation",
    title: "Stop watching Spectra",
    description: "Take the page back from Spectra while it works; the work goes on.",
    ui: ["app.follow.stop"],
    reach: user("Follow is the user's view of Spectra's artifact, so only the user leaves it."),
  },
  {
    id: "conversation.answer",
    area: "conversation",
    title: "Answer Spectra or approve a change",
    description: "Answer a question Spectra asked, or approve or reject a change it proposed.",
    server: ["spectraHarness:answer", "spectraRuns:claimConfirmation", "spectraRuns:rejectConfirmation", "spectraRuns:reviseConfirmation"],
    reach: user("An answer or an approval is the user's decision about Spectra's artifact."),
  },
  {
    id: "conversation.review_ai_edit",
    area: "conversation",
    title: "Review or undo Spectra's changes",
    description: "Dismiss an AI edit or revert what a Spectra run changed.",
    server: ["spectraArtifacts:dismissAiEdit", "changeGroups:revertPlanForRun"],
    reach: user("Reviewing and reverting Spectra's work is the user's control over it."),
  },

  // Work
  {
    id: "conversation.undo_previous_run",
    area: "conversation",
    title: "Undo the previous Spectra run",
    description: "Reverse the preceding run in this thread using its saved state, preserving later human edits.",
    keywords: ["undo that", "revert", "previous change"],
    server: ["spectraRunUndo:reverseWrites"],
    reach: tool("undo_previous_run"),
  },

  {
    id: "work.create",
    area: "work",
    title: "Create artifact",
    description: "Create a document, presentation, sheet, quiz, flashcard deck, planner, timetable, whiteboard, code or agent.",
    keywords: ["new", "make", "write", "build", "artifact"],
    server: ["spectraArtifacts:create"],
    reach: tool("create_artifact"),
  },
  {
    id: "work.edit",
    area: "work",
    title: "Edit artifact",
    description: "Change the content of any artifact: text, slides, cells, questions, cards, tasks, board objects, files. Every editor command that changes content is reached this way.",
    keywords: ["change", "format", "insert", "fix", "rewrite", "update"],
    reach: tool("edit_artifact"),
  },
  {
    id: "work.add_picture",
    area: "work",
    title: "Put a picture in an artifact",
    description: "Copy a picture into a document, presentation or whiteboard, from the Library, another artifact, an attachment, an email, a connected drive or the web.",
    keywords: ["image", "photo", "insert", "illustration", "figure"],
    reach: tool("add_picture", { example: { id: "wx1", pictures: [{ from: "wx2", alt: "A map of Sicily" }] } }),
  },
  {
    id: "work.read",
    area: "work",
    title: "Read artifact",
    description: "Read the content of an artifact.",
    keywords: ["open", "look at", "check"],
    reach: tool("read_artifact"),
  },
  {
    id: "work.search",
    area: "work",
    title: "Search everything",
    description: "Search artifact, conversations, calendar events, school records and memory by meaning.",
    keywords: ["find", "look up", "where is"],
    server: ["semantic:search", "semantic:related"],
    reach: tool("search", { example: { query: "cell biology" } }),
  },
  {
    id: "work.insert_reference",
    area: "work",
    title: "Embed an artifact",
      description: "Embed one artifact, live, inside another (hostWorkId, targetWorkId, label?, after?, before?, at?, item?, field?, slide?, x?, y?, width?, height?, show?, sections?, graph?, cells?). In a document, after names a heading and places it at the end of that section, or quotes a few words of a paragraph and places it right below; before places it just above; at start opens the document. In slides, slide says which one. In a quiz or a deck, item says which question or card and field which of its words. A spreadsheet can show one graph or some cells.",
    keywords: ["link", "embed", "cite", "connect", "graph", "chart", "excel", "table", "data"],
    ui: ["app.reference.insert"],
    server: ["artifactEmbeds:create", "spectraArtifactLinks:create", "spectraArtifactLinks:remove"],
    reach: tool("insert_reference", { appCommand: "insert_reference", example: { hostWorkId: "wx1", targetWorkId: "wx2" } }),
  },
  {
    id: "work.pick_reference",
    area: "work",
    title: "Pick what to embed",
    description: "Open the picker for what to embed in the open artifact.",
    ui: ["app.reference.begin-picking"],
    reach: user("The picker is for the user to choose from. Spectra embeds an artifact by its id with work.insert_reference."),
  },
  {
    id: "work.embeds",
    area: "work",
    title: "Read the embeds in an artifact",
    description: "See the live embeds inside an artifact: what each shows, where it sits, and whether it follows the live artifact or a pinned version.",
    keywords: ["embed", "reference", "linked artifact", "what does this include"],
    reach: tool("read_embeds", { example: { artifactId: "wx1" } }),
  },
  {
    id: "work.manage_embed",
    area: "work",
    title: "Change or remove an embed",
    description: "Resize a live embed, choose which of the artifact's parts, graphs or cells it shows, make it follow the live artifact or pin it to a version, check a pinned one again, or remove it from the artifact.",
    keywords: ["embed", "embedded", "reference", "pin", "unpin", "resize", "expand", "compact", "remove", "refresh"],
    server: ["artifactEmbeds:update", "artifactEmbeds:remove", "artifactEmbedPlacementActions:refresh"],
    reach: tool("manage_embed", { appCommand: "manage_embed", example: { artifactId: "wx1", embedId: "e1", action: "resize", mode: "expanded" } }),
  },
  {
    id: "work.show_in_reply",
    area: "work",
    title: "Show an artifact in the reply",
    description: "Place a live, usable artifact in Spectra's reply: a deck to study, a quiz to take, slides to step through.",
    keywords: ["show", "embed", "inline", "play", "study", "here", "in the chat"],
    server: ["artifactEmbeds:create"],
    reach: tool("show_work", { appCommand: "show_work", example: { artifactId: "wx1" } }),
  },
  {
    id: "work.save_version",
    area: "work",
    title: "Save a version",
    description: "Name a checkpoint of an artifact that the user can return to from its history.",
    keywords: ["history", "checkpoint", "snapshot", "keep"],
    server: ["changeGroups:createNamedCheckpoint"],
    reach: tool("save_version", { appCommand: "save_version", example: { artifactId: "wx1", name: "Before the rewrite" } }),
  },
  {
    id: "work.history",
    area: "work",
    title: "Read version history",
    description: "See an artifact's saved versions: when each was made, by whom, and its name.",
    keywords: ["history", "versions", "earlier", "changes", "who changed"],
    reach: tool("read_versions", { example: { artifactId: "wx1" } }),
  },
  {
    id: "work.restore_version",
    area: "work",
    title: "Restore a version",
    description: "Bring an artifact back to an earlier version from its history. The current artifact is saved as a version first.",
    keywords: ["history", "undo", "restore", "go back", "revert"],
    reach: tool("restore_version", { appCommand: "restore_version", example: { artifactId: "wx1", versionId: "v1" } }),
  },
  {
    id: "work.request_access",
    area: "work",
    title: "Ask for access",
    description: "Ask the owner for access to work, or answer such a request.",
    server: ["artifactAccessRequests:*"],
    reach: user("Asking for and granting access happens between people, under their own names."),
  },
  {
    id: "work.publish_runtime",
    area: "work",
    title: "Publish a code runtime",
    description: "Publish or unpublish the live build of a code artifact.",
    server: ["spectraRuntimeBuilds:*"],
    keywords: ["publish", "deploy", "release", "go live", "take down"],
    reach: tool("publish_code", { appCommand: "publish_code", example: { artifactId: "wx1", action: "publish" } }),
  },

  // Library
  {
    id: "library.organize",
    area: "library",
    title: "Organize the library",
    description: "Create a folder, rename, move or add a shortcut to items in the library.",
    keywords: ["folder", "rename", "move", "tidy", "sort", "shortcut"],
    ui: ["app.library.organize"],
    server: ["orgTree:createFolder", "orgTree:rename", "orgTree:renameWork", "orgTree:move", "orgTree:folderOf", "orgTree:undoFolderOf", "orgTree:createReference", "orgTree:placeWork", "orgTree:removeFromWorkspace"],
    reach: tool("organize_library", { appCommand: "organize_library", example: { action: "create_folder", name: "Biology" } }),
  },
  {
    id: "tray.manage",
    area: "tray",
    title: "Gather things in the tray",
    description: "Pick several artifacts, folders or threads into the tray, take them out, or open artifacts side by side.",
    keywords: ["pick", "select", "gather", "collect", "side by side", "compare", "tiles"],
    server: ["orgTree:trayItems"],
    reach: tool("tray", { appCommand: "use_tray", example: { action: "add", ids: ["wx1"] } }),
  },
  {
    id: "works.open",
    area: "works",
    title: "Continue a work",
    description: "See what is in progress, and open a work as it was left.",
    keywords: ["continue", "in progress", "pick up", "resume", "where was i"],
    server: ["workUnits:saveArrangement"],
    reach: tool("works", { appCommand: "look_at_works", example: { action: "list" } }),
  },
  {
    id: "works.manage",
    area: "works",
    title: "Start or change a work",
    description: "Start a work from a goal or from artifacts, add what belongs, make this conversation its chat, set its next step and due day, mark it completed or remove it.",
    keywords: ["work", "project", "goal", "keep as work", "next step", "finish", "complete", "group for a task"],
    server: ["workUnits:start", "workUnits:update", "workUnits:remove", "workUnits:restore", "workUnits:putBack", "workChats:move", "workChats:undoMove"],
    reach: tool("works", { appCommand: "change_works", example: { action: "start", title: "Economics IA", goal: "A finished commentary on the sugar tax" } }),
  },
  {
    id: "works.chat",
    area: "works",
    title: "Go on in a work's chat",
    description: "Every work has one lasting chat. Open it, start it afresh or go on in an earlier one.",
    keywords: ["chat", "conversation", "start afresh", "earlier chat", "thread of a work"],
    server: ["workChats:open", "workChats:renew", "workChats:bringBack"],
    reach: user("Which conversation the user writes in is theirs to choose. Spectra already speaks in the work's chat and reads the earlier ones with read_thread."),
  },
  {
    id: "library.propose",
    area: "library",
    title: "Propose something to make or tidy",
    description: "Draw a space, folder, work or a tidier Library before it exists, for the user to accept or decline.",
    keywords: ["suggest", "propose", "idea", "tidy", "reorganize", "accept", "decline"],
    server: ["proposals:offer", "proposals:answer"],
    reach: tool("propose", { appCommand: "propose", example: { why: "They are all Biology.", make: [{ key: "bio", kind: "workspace", name: "Biology" }], move: [{ ids: ["n1"], into: "bio" }] } }),
  },
  {
    id: "library.trash",
    area: "library",
    title: "Move to the Trash",
    description: "Move artifact or folders to the Trash, where the user can restore them.",
    keywords: ["delete", "remove", "bin", "get rid of"],
    ui: ["app.library.delete"],
    server: ["orgTree:trash", "spectraArtifacts:archive", "spectraArtifactWrites:archive", "spectraWorkspaces:archive"],
    reach: tool("move_to_trash", { appCommand: "delete_library_items", example: { targetIds: ["n1"] } }),
  },
  {
    id: "library.restore",
    area: "library",
    title: "Restore from the Trash",
    description: "Bring items back from the Trash.",
    keywords: ["undelete", "bring back", "trash", "recover"],
    server: ["orgTree:restore"],
    reach: tool("restore_from_trash", { appCommand: "restore_library_items", example: { targetIds: ["n1"] } }),
  },
  {
    id: "library.delete_forever",
    area: "library",
    title: "Delete permanently",
    description: "Empty the Trash or delete artifacts and spaces for good.",
    server: ["orgTree:purge", "spectraArtifacts:permanentlyDelete", "spectraWorkspaces:permanentlyDelete", "spectraArtifactDeletion:*"],
    reach: user("Spectra never deletes permanently. It moves things to the Trash, and the user empties it."),
  },
  {
    id: "library.pin",
    area: "library",
    title: "Pin in the library",
    description: "Pin or unpin items and their sources.",
    keywords: ["favourite", "star", "keep at the top"],
    server: ["orgTree:setPinned", "orgTree:pinSources"],
    reach: tool("organize_library", { fixed: { action: "pin" }, appCommand: "pin_library_item", example: { targetIds: ["n1"] } }),
  },
  {
    id: "library.workspaces",
    area: "library",
    title: "Create or rename a space",
    description: "Create a space or change its name and details.",
    keywords: ["class", "project", "new space", "workspace"],
    server: ["spectraWorkspaces:create", "spectraWorkspaces:update", "spectraWorkspaces:fromFolder", "spectraWorkspaces:fromNodes"],
    reach: tool("organize_library", { fixed: { action: "create_workspace" }, appCommand: "organize_library", example: { name: "Physics" } }),
  },
  {
    id: "library.import",
    area: "library",
    title: "Add files",
    description: "Add files to the Library from the user's device, a computer or a cloud account, or import a space package.",
    keywords: ["upload", "add file", "import", "sync"],
    ui: ["app.library.import", "app.workspace.import"],
    server: ["artifactImports:*", "spectraWorkspaces:importPortableManifest", "spectraArtifacts:createImportedResource"],
    reach: user("Files come from the browser's file picker, which only the user can open."),
  },
  {
    id: "library.export",
    area: "library",
    title: "Export",
    description: "Make a file of one or many artifacts (PDF, Word, PowerPoint, Excel, Anki and more), in one file or a zip, print them, or put a copy in Google Drive or OneDrive: ids, format?, separate?, name?.",
    keywords: ["download", "pdf", "word", "docx", "zip", "save as", "print", "powerpoint", "excel", "anki"],
    reach: tool("export_artifact", { example: { ids: ["w1"], format: "pdf" } }),
  },
  {
    id: "library.sync_policy",
    area: "library",
    title: "Change how items sync",
    description: "Change where items are stored and how they sync with the user's computer: preset, contentDirection, discovery, structure, cloudContent, timing, protectedOriginal, includeGlobs, excludeGlobs.",
    keywords: ["storage", "sync", "offline", "device", "mirror"],
    ui: ["app.sync.policy.change"],
    // Sync settings write the same stored choice, worded for one folder.
    server: ["syncPolicy:*", "syncSettings:change", "syncSettings:bringKindsIn", "syncSettings:turnOnNewSync"],
    reach: tool("change_sync_policy", { appCommand: "change_sync_policy", example: { targetIds: ["n1"], patch: { timing: "manual" } } }),
  },

  // Comments
  {
    id: "comments.add",
    area: "comments",
    title: "Add a comment",
    description: "Leave a comment on an artifact, on one region or the whole item.",
    keywords: ["feedback", "note", "annotate", "review"],
    ui: ["app.comments.add"],
    server: ["artifactComments:create"],
    reach: tool("add_comment", { appCommand: "add_comment", example: { artifactId: "wx1", body: "Cite this claim." } }),
  },
  {
    id: "comments.read",
    area: "comments",
    title: "Read comments",
    description: "Read the comment threads on an artifact: who said what, where, and whether it is resolved.",
    keywords: ["feedback", "review notes", "what did they say"],
    reach: tool("read_comments", { example: { artifactId: "wx1" } }),
  },
  {
    id: "comments.open",
    area: "comments",
    title: "Open comments",
    description: "Show the comments panel of the open artifact.",
    ui: ["app.comments.open"],
    reach: user("It only shows a panel in the user's editor. Spectra reads work with read_artifact."),
  },
  {
    id: "comments.manage",
    area: "comments",
    title: "Edit, resolve or delete comments",
    description: "Edit a comment, resolve it, move its anchor or delete it.",
    server: ["artifactComments:updateBody", "artifactComments:setResolved", "artifactComments:reanchor", "artifactComments:remove"],
    reach: tool("manage_comment", { appCommand: "manage_comment", example: { artifactId: "wx1", commentId: "c1", action: "resolve" } }),
  },
  {
    id: "comments.notifications",
    area: "comments",
    title: "Comment notifications",
    description: "Mark comment notifications read or choose which ones arrive.",
    server: ["artifactComments:setNotificationPreference", "artifactComments:markNotificationsRead"],
    reach: user("Notifications record what the user has seen and wants to see."),
  },

  // Settings
  {
    id: "settings.change",
    area: "settings",
    title: "Change settings",
    description: "Change appearance (theme, density, text size, contrast, motion), general, AI, writing, notifications, privacy or accessibility settings.",
    keywords: ["dark mode", "light mode", "theme", "preferences", "font size", "compact"],
    ui: ["app.settings.change"],
    server: ["accountPreferences:writeLayer"],
    reach: tool("change_settings", { appCommand: "change_spectra_settings", example: { patch: { appearance: { theme: "dark" } } } }),
  },
  {
    id: "settings.models",
    area: "settings",
    title: "Change the default AI models",
    description: "The model new chats, helpers and simple helpers start with, and which AI takes over at a limit. Only on request: model by name, thinking?, for?, atLimit?, asked (the words used).",
    keywords: ["default model", "main model", "limit", "helpers"],
    reach: tool("models", { fixed: { action: "default" }, appCommand: "change_spectra_settings", example: { model: "Opus", asked: "make Opus my default" } }),
  },
  {
    id: "settings.clear_cache",
    area: "settings",
    title: "Clear the local compute cache",
    description: "Clear the cache this browser keeps for running code and previews.",
    ui: ["app.settings.clear-compute-cache"],
    reach: user("The cache lives in the user's browser. Spectra works on the server and cannot reach it."),
  },

  // Permissions
  {
    id: "permissions.ai",
    area: "permissions",
    title: "Change what an AI may do",
    description: "Choose Careful, Balanced or Full access, or allow, ask or off for one kind of action.",
    keywords: ["permissions", "careful", "balanced", "full access", "allow", "approval"],
    ui: ["app.security.authority-mode"],
    reach: user(PERMISSION_REASON),
  },
  {
    id: "permissions.credentials",
    area: "permissions",
    title: "Change sign-in and credentials",
    description: "Change passwords, sign-in methods or stored secrets.",
    ui: ["app.security.credentials"],
    server: ["secretBridge:write", "secretBridge:revoke", "secretBridge:eraseDeletedIdentity"],
    reach: user("Credentials are never handled by Spectra AI."),
  },
  {
    id: "permissions.delete_account",
    area: "permissions",
    title: "Delete the account",
    description: "Delete the user's Spectra account.",
    ui: ["app.security.delete-account"],
    reach: user("Deleting an account is never done by Spectra AI."),
  },

  // Mail
  {
    id: "mail.write",
    area: "mail",
    title: "Write an email",
    description: "Put an email in Mail's Drafts for the person to read and send: to, cc?, bcc?, subject, body, attachments? (Library artifacts, sent as links).",
    keywords: ["email", "draft", "message", "write to", "reply"],
    server: ["mail:createEmail", "mail:saveDraft"],
    reach: tool("mail", { fixed: { action: "draft" }, appCommand: "draft_email", example: { to: [{ address: "ms.ortiz@school.example" }], subject: "Essay extension", body: "Hi Ms Ortiz,\n\nCould I have until Friday?" } }),
  },
  {
    id: "mail.send",
    area: "mail",
    title: "Send an email",
    description: "Send an email from the person's default account, or schedule it with sendAt. The person approves who it goes to and the words first, and has ten seconds to undo.",
    keywords: ["email", "send", "schedule", "message"],
    server: ["mail:sendNew", "mail:send", "mail:unsend"],
    reach: tool("mail", { fixed: { action: "send" }, appCommand: "send_email", example: { to: [{ address: "ms.ortiz@school.example" }], subject: "Essay extension", body: "Hi Ms Ortiz,\n\nCould I have until Friday?" } }),
  },
  {
    id: "mail.organize",
    area: "mail",
    title: "Put email in order",
    description: "Archive, label, move, star or mark received emails as read, in Outlook or Gmail: ids from read_mail, change, name? (the label or folder).",
    keywords: ["archive", "label", "folder", "sort my email", "tidy inbox", "mark as read", "star"],
    server: ["mailWork:putInOrder"],
    reach: tool("mail", { fixed: { action: "organize" }, appCommand: "organize_mail", example: { ids: ["m1"], change: "archive" } }),
  },
  {
    id: "mail.delete",
    area: "mail",
    title: "Delete a received email",
    description: "Put an email in the account's Trash or Junk.",
    keywords: ["delete email", "trash", "junk", "spam"],
    reach: user("Deleting an email is only ever the person's own press, in Mail."),
  },
  {
    id: "mail.alone",
    area: "mail",
    title: "What Spectra does with email by itself",
    description: "Let Spectra sort new email and write replies ready while the person is away, or stop it.",
    keywords: ["sort by itself", "reply ready", "background", "automatic replies"],
    server: ["mailWork:setAlone"],
    reach: user("What Spectra may do with their email by itself is the person's own choice."),
  },
  {
    id: "mail.reply_ready",
    area: "mail",
    title: "Open or put away a reply that is ready",
    description: "Open the answer Spectra wrote to an email, as a draft of theirs, or put it away.",
    keywords: ["reply ready", "suggested reply"],
    server: ["mailWork:openReply", "mailWork:dismissReply"],
    reach: user("Whether to use a reply that is ready is the person's; asked for an answer, Spectra writes one with the mail tool."),
  },
  {
    id: "mail.settings",
    area: "mail",
    title: "Change mail settings",
    description: "Pick the account new emails go from and write signatures.",
    keywords: ["signature", "default account", "from"],
    server: ["mail:setMailbox"],
    reach: user("Which account speaks for the person, and how they sign, is theirs to set."),
  },
  {
    id: "mail.sorting",
    area: "mail",
    title: "Sort the inbox with AI",
    description: "Turn inbox sorting on or off.",
    keywords: ["needs you", "sort", "triage", "inbox"],
    server: ["mail:setSorting"],
    reach: user("Sending email text to the AI is the person's own choice."),
  },
  {
    id: "mail.keep",
    area: "mail",
    title: "Let Spectra read my email",
    description: "Keep the words of received email so Spectra can find, summarise and draft replies; switching off deletes them.",
    keywords: ["read my email", "keep email", "inbox", "ai email"],
    server: ["mailStore:setKeep"],
    reach: user("Letting the AI keep and read received email is the person's own choice."),
  },
  {
    id: "mail.manage_draft",
    area: "mail",
    title: "Delete or retry an email",
    description: "Delete a draft, or try a failed send again.",
    keywords: ["delete draft", "retry", "failed"],
    server: ["mail:remove", "mail:retry"],
    reach: user("Deleting a draft or sending one again happens from Mail's own buttons."),
  },

  // Calendar
  {
    id: "calendar.add_event",
    area: "calendar",
    title: "Add a calendar event",
    description: "Add a personal event to the calendar: title, start, end?, allDay?, notes?, alreadyHappened? (only to log something that already happened).",
    keywords: ["schedule", "meeting", "appointment", "remind", "book"],
    server: ["calendar:createPersonalItem"],
    reach: tool("calendar", { fixed: { action: "add_event" }, appCommand: "create_calendar_personal_event", example: { title: "Dentist", start: "2026-10-06T09:00" } }),
  },
  {
    id: "calendar.schedule_task",
    area: "calendar",
    title: "Schedule a task",
    description: "Put a work block for a planner task on the calendar: taskId, start, end.",
    keywords: ["plan", "block time", "study session"],
    server: ["calendar:scheduleTask"],
    reach: tool("calendar", { fixed: { action: "schedule_task" }, appCommand: "schedule_calendar_task", example: { taskId: "wx1", start: "2026-10-06T16:00", end: "2026-10-06T17:00" } }),
  },
  {
    id: "calendar.move_block",
    area: "calendar",
    title: "Move a work block",
    description: "Move a scheduled work block: itemId, start, end?, expectedRevision.",
    keywords: ["reschedule", "drag"],
    server: ["calendar:moveWorkBlock"],
    reach: tool("calendar", { fixed: { action: "move_block" }, appCommand: "move_calendar_block", example: { itemId: "b1", start: "2026-10-07T16:00", expectedRevision: 1 } }),
  },
  {
    id: "calendar.resize_block",
    area: "calendar",
    title: "Resize a work block",
    description: "Change when a scheduled work block ends: itemId, end, expectedRevision.",
    keywords: ["longer", "shorter", "extend"],
    server: ["calendar:resizeWorkBlock"],
    reach: tool("calendar", { fixed: { action: "resize_block" }, appCommand: "resize_calendar_block", example: { itemId: "b1", end: "2026-10-07T18:00", expectedRevision: 1 } }),
  },
  {
    id: "calendar.complete_block",
    area: "calendar",
    title: "Complete a work block",
    description: "Mark a scheduled work block done: itemId from read_calendar.",
    keywords: ["done", "finished", "tick off"],
    server: ["calendar:completeWorkBlock"],
    reach: tool("calendar", { fixed: { action: "done" }, appCommand: "complete_calendar_block", example: { itemId: "b1" } }),
  },
  {
    id: "calendar.add_task",
    area: "calendar",
    title: "Add a task",
    description: "Add a task to the Tasks list: title, start? (when it's due), allDay?, notes?.",
    keywords: ["to do", "todo", "remind me", "homework"],
    server: ["calendar:createPersonalItem"],
    reach: tool("calendar", { fixed: { action: "add_task" }, appCommand: "create_calendar_personal_event", example: { title: "Bio essay", start: "2099-12-04", allDay: true } }),
  },
  {
    id: "calendar.complete_task",
    area: "calendar",
    title: "Finish a task",
    description: "Tick off a task, or take the tick back with done false: itemId of one from Spectra, Google Tasks or To Do (read_calendar), or a school task's recordId. On a school task it is the user's own mark; nothing is handed in.",
    keywords: ["done", "finished", "tick off", "complete"],
    server: ["calendar:completeWorkBlock", "calendarLayers:setTaskDone", "aiCalendar:markDone"],
    reach: tool("calendar", { fixed: { action: "done" }, appCommand: "complete_calendar_block", example: { itemId: "t1" } }),
  },
  {
    id: "calendar.edit_item",
    area: "calendar",
    title: "Change an event or task",
    description: "Change the title, notes or linked artifacts of an event or task the user added: itemId, title?, notes?, link? (artifact ids to add).",
    keywords: ["rename", "notes", "link", "attach"],
    server: ["calendar:editPersonalItem", "aiCalendar:edit"],
    reach: tool("calendar", { fixed: { action: "edit" }, appCommand: "edit_calendar_item", example: { itemId: "t1", notes: "Bring a calculator" } }),
  },
  {
    id: "calendar.make_plan",
    area: "calendar",
    title: "Make a plan for a task",
    description: "Make a Plan artifact for an event, a task or a school task (its recordId), linked from it: itemId.",
    keywords: ["plan", "break down", "steps"],
    server: ["calendar:makePlanFor", "aiCalendar:makePlan"],
    reach: tool("calendar", { fixed: { action: "make_plan" }, appCommand: "plan_calendar_item", example: { itemId: "t1" } }),
  },
  {
    id: "calendar.show_calendars",
    area: "calendar",
    title: "Choose which calendars show",
    description: "Show, hide or recolour an outside calendar or task list in the Calendar: calendar (its name), show (yes, no, only, or all alone), colour?.",
    keywords: ["hide calendar", "colour", "layers", "only show"],
    server: ["calendarLayers:setShown", "calendarLayers:onlyShow", "calendarLayers:showAll", "calendarLayers:setColour", "calendarLayers:setOptions", "aiCalendar:showCalendars"],
    reach: tool("show_calendars", { appCommand: "show_calendars", example: { calendar: "Family", show: "no" } }),
  },
  {
    id: "calendar.link_calendar",
    area: "calendar",
    title: "Add or remove an outside calendar",
    description: "Link a calendar by its address or from Google or Outlook, sync it now, or remove it.",
    keywords: ["ics", "subscribe", "google calendar", "outlook", "sync calendar"],
    server: ["calendarLayers:addLink", "calendarLayers:attach", "calendarLayers:syncNow", "calendarLayers:resetFeed", "calendarLayers:stopFeed", "calendarLayers:remove"],
    reach: user("Linking or removing an outside calendar is the person's own choice."),
  },
  {
    id: "calendar.remove_event",
    area: "calendar",
    title: "Remove a calendar event",
    description: "Take a personal event or a work block off the calendar: itemId from read_calendar. One from Google Calendar or Outlook asks the user first.",
    keywords: ["delete event", "cancel", "clear"],
    server: ["calendar:removePersonalItem"],
    reach: tool("calendar", { fixed: { action: "remove_event" }, appCommand: "remove_calendar_event", example: { itemId: "e1" } }),
  },
  {
    id: "calendar.change_outside",
    area: "calendar",
    title: "Change an event in Google Calendar or Outlook",
    description: "Change an event in a calendar they have linked, for them alone: itemId from read_calendar (it starts with outside:), title?, start?, end?, allDay?, notes?, location?, everyDate?.",
    keywords: ["google calendar", "outlook calendar", "reschedule", "move event"],
    reach: tool("calendar", { fixed: { action: "change_event" }, appCommand: "write_outside_event", example: { itemId: "outside:l1:e1", title: "Dentist" } }),
  },
  {
    id: "calendar.remove_outside",
    area: "calendar",
    title: "Remove an event from Google Calendar or Outlook",
    description: "Take an event off a calendar they have linked, which asks them first: itemId from read_calendar (it starts with outside:), everyDate?.",
    keywords: ["google calendar", "outlook calendar", "delete event", "cancel"],
    reach: tool("calendar", { fixed: { action: "remove_event" }, appCommand: "remove_outside_event", example: { itemId: "outside:l1:e1" } }),
  },

  // Schedules
  {
    id: "schedules.make",
    area: "schedules",
    title: "Make a schedule",
    description: "Have Spectra do something by itself at a set time, once, every few hours, daily or on chosen weekdays: words, when, name?.",
    keywords: ["every day", "every week", "every monday", "automatically", "routine", "recurring", "at a time", "scheduled"],
    server: ["schedules:make"],
    reach: tool("schedules", { fixed: { action: "make" }, appCommand: "manage_schedule", example: { words: "Plan my week.", when: { every: "week", days: ["sunday"], time: "17:00" } } }),
  },
  {
    id: "schedules.change",
    area: "schedules",
    title: "Change or pause a schedule",
    description: "Change what a schedule does or when, or pause it: id from schedules list, words?, when?, name?.",
    keywords: ["pause", "resume", "routine", "different time"],
    server: ["schedules:change"],
    reach: tool("schedules", { fixed: { action: "change" }, appCommand: "manage_schedule", example: { id: "s1", name: "My week" } }),
  },
  {
    id: "schedules.run",
    area: "schedules",
    title: "Run a schedule now",
    description: "Run one of the schedules once now, beside its own times: id from schedules list.",
    keywords: ["now", "routine", "again"],
    server: ["schedules:runNow"],
    reach: tool("schedules", { fixed: { action: "run" }, appCommand: "manage_schedule", example: { id: "s1" } }),
  },
  {
    id: "schedules.delete",
    area: "schedules",
    title: "Delete a schedule",
    description: "Delete a schedule and its results: id from schedules list. What it made in the Library stays.",
    keywords: ["remove", "stop", "routine", "cancel"],
    server: ["schedules:remove"],
    reach: tool("schedules", { fixed: { action: "delete" }, appCommand: "manage_schedule", example: { id: "s1" } }),
  },
  {
    id: "schedules.results",
    area: "schedules",
    title: "Open a schedule's result",
    description: "Read what a schedule found and take it further in a conversation.",
    server: ["schedules:seen", "schedules:takeFurther"],
    reach: user("Opening a result says the person has read it, and going on from one is their own message. The AI reads the results with the schedules tool."),
  },

  // Reminders
  {
    id: "reminders.mark_read",
    area: "reminders",
    title: "Mark reminders read",
    description: "Mark planner and timetable reminders as read.",
    server: ["plannerReminders:markRead", "timetableReminders:markRead"],
    reach: user("Marking a reminder read records that the user saw it."),
  },

  // Devices: Bridge on the user's computers
  {
    id: "devices.status",
    area: "devices",
    title: "Check devices",
    description: "Read the user's computers connected through Bridge: each one's state, folders, last sync and any problem, with ids for the other device actions.",
    keywords: ["bridge", "computer", "desktop", "laptop", "sync status", "folders", "is my computer connected", "explain a problem"],
    reach: tool("devices", { fixed: { action: "status" }, appCommand: "read_devices", example: {} }),
  },
  {
    id: "devices.list_names",
    area: "devices",
    title: "See file names on a computer",
    description: "Find files and folders on the user's computer by name, or list a folder. Names only, never contents. Use it when something isn't in Spectra.",
    keywords: ["files on my computer", "what files do i have", "find a file", "my documents", "downloads", "desktop files"],
    reach: tool("devices", { fixed: { action: "list_names" }, appCommand: "read_computer_names", example: { path: "Documents" } }),
  },
  {
    id: "devices.bring_in",
    area: "devices",
    title: "Bring in files from the computer",
    description: "Bring files or folders from list_names into Spectra. The computer asks the user first. Folders and Office files stay in step; other files come in as copies.",
    keywords: ["sync this file", "bring it in", "import from my computer", "add this to spectra", "read a file on my computer"],
    reach: tool("devices", { fixed: { action: "bring_in" }, appCommand: "bring_from_computer", example: { paths: ["Documents/IB/Lab report.docx"] } }),
  },
  {
    id: "devices.pair",
    area: "devices",
    title: "Connect this computer",
    description: "Connect the user's computer to Spectra so Bridge syncs its files. Spectra offers Spectra for desktop if it is missing; in the app, or a browser on the same computer, it connects by itself.",
    keywords: ["pair", "bridge", "set up", "install", "connect my computer", "local files", "desktop files"],
    ui: ["app.devices.pair"],
    server: ["bridge:requestPairing"],
    reach: tool("devices", { fixed: { action: "pair" }, appCommand: "pair_device", example: {} }),
  },
  {
    id: "devices.add_folder",
    area: "devices",
    title: "Add a folder",
    description: "Open the folder picker on the user's computer so they choose a folder to use in Spectra.",
    keywords: ["sync a folder", "choose folder", "select location", "bridge folder"],
    ui: ["app.devices.add-folder"],
    reach: tool("devices", { fixed: { action: "add_folder" }, appCommand: "control_device", example: {} }),
  },
  {
    id: "devices.add_files",
    area: "devices",
    title: "Add files",
    description: "Open the native picker so the user chooses one or more individual files to sync, without granting access to their folder.",
    keywords: ["sync files", "select files", "single file", "multiple files", "bridge files"],
    ui: ["app.devices.add-files"],
    reach: tool("devices", { fixed: { action: "add_files" }, appCommand: "control_device", example: {} }),
  },
  {
    id: "devices.retry_folder",
    area: "devices",
    title: "Retry a folder",
    description: "Try a folder that stopped syncing again (grantId from devices status).",
    keywords: ["fix folder", "folder unavailable", "resync"],
    reach: tool("devices", { fixed: { action: "retry_folder" }, appCommand: "control_device", example: { grantId: "grant_1" } }),
  },
  {
    id: "devices.pause_folder",
    area: "devices",
    title: "Pause or resume a folder",
    description: "Pause syncing for one folder, or resume it (grantId from devices status).",
    keywords: ["stop syncing folder", "resume folder"],
    reach: tool("devices", { fixed: { action: "pause_folder" }, appCommand: "control_device", example: { grantId: "grant_1" } }),
  },
  {
    id: "devices.remove_folder",
    area: "devices",
    title: "Remove a folder",
    description: "Stop syncing a folder. Its files stay on the computer, and their copies stay in Spectra.",
    keywords: ["unsync folder", "forget folder"],
    reach: tool("devices", { fixed: { action: "remove_folder" }, appCommand: "control_device", example: { grantId: "grant_1" } }),
  },
  {
    id: "devices.pause",
    area: "devices",
    title: "Pause or resume syncing",
    description: "Pause syncing for every folder on the user's computer, or resume it.",
    keywords: ["stop syncing", "resume syncing", "pause bridge"],
    ui: ["app.devices.pause"],
    reach: tool("devices", { fixed: { action: "pause_syncing" }, appCommand: "control_device", example: {} }),
  },
  {
    id: "devices.show_logs",
    area: "devices",
    title: "Show the sync log",
    description: "Open the sync log on the user's computer, to see what went wrong.",
    keywords: ["logs", "diagnose bridge", "what happened"],
    reach: tool("devices", { fixed: { action: "show_logs" }, appCommand: "control_device", example: {} }),
  },
  {
    id: "devices.update",
    area: "devices",
    title: "Update Spectra for desktop",
    description: "Install the new version of Spectra for desktop on the user's computer when one is ready.",
    keywords: ["upgrade bridge", "out of date"],
    reach: tool("devices", { fixed: { action: "update" }, appCommand: "control_device", example: {} }),
  },
  {
    id: "devices.remove",
    area: "devices",
    title: "Remove a device",
    description: "Unpair one of the user's computers (deviceId from devices status) and stop its syncing. Files on that computer stay.",
    keywords: ["unpair", "disconnect computer", "forget device", "revoke"],
    server: ["bridge:revokeDevice"],
    reach: tool("devices", { fixed: { action: "remove_device" }, appCommand: "remove_device", example: { deviceId: "d1" } }),
  },
  {
    id: "devices.folder_new_files",
    area: "devices",
    title: "Choose whether a folder's new files sync",
    description: "Whether files added later to one synced folder come into Spectra by themselves or wait to be picked, or have it follow the choice for all folders.",
    keywords: ["new files", "auto sync folder", "only picked files", "folder settings"],
    server: ["syncPolicy:setFolderNewFiles"],
    reach: tool("devices", { fixed: { action: "new_files" }, appCommand: "change_folder_sync", example: { mountId: "m1", newFiles: "off" } }),
  },
  {
    id: "devices.sync_now",
    area: "devices",
    title: "Sync now",
    description: "Bring a file or OneNote page, or everything, in step with the computer now instead of at its next try.",
    keywords: ["sync now", "resync", "retry sync", "stuck", "not syncing"],
    server: ["bridge:syncNow"],
    reach: tool("devices", { fixed: { action: "sync_now" }, appCommand: "change_folder_sync", example: { artifactId: "a1" } }),
  },
  {
    id: "devices.link_folders",
    area: "devices",
    title: "Link the same folder on two computers",
    description: "Treat a folder synced from two computers (OneDrive, Dropbox, iCloud) as one, so its files come into Spectra once; or unlink them.",
    keywords: ["onedrive", "same folder", "duplicates", "two computers", "merge folders"],
    server: ["bridgeSync:linkSameFolder", "bridgeSync:unlinkSameFolder"],
    reach: tool("devices", { fixed: { action: "link_folders" }, appCommand: "change_folder_sync", example: { mountId: "m1", twinMountId: "m2" } }),
  },
  {
    id: "devices.native_writes",
    area: "devices",
    title: "Change native writes",
    description: "Choose when Spectra may write back to desktop files: always, ask first, or never.",
    keywords: ["write back", "desktop files", "bridge trust"],
    reach: user(PERMISSION_REASON),
  },
  {
    id: "devices.conflicts",
    area: "devices",
    title: "Resolve a desktop file conflict",
    description: "Choose which version of a changed desktop file to keep.",
    server: ["replicas:resolveExternalConflict", "replicas:applyProtectedPending", "replicas:discardProtectedPending", "replicas:forkProtectedPending"],
    reach: user("Choosing which version of a file on the user's computer survives is the user's decision."),
  },

  // Connections
  {
    id: "connections.connect",
    area: "connections",
    title: "Add a connection",
    description: "Open the Connect sheet on Connections, optionally on Google, Microsoft or Notion, so the user connects an account or this computer. Disconnecting is on the account's own page.",
    keywords: ["connect google", "connect microsoft", "connect onedrive", "connect notion", "add account", "link account", "sign in to google"],
    ui: ["app.connections.connect"],
    server: [
      "managebac:configure", "managebac:disconnect", "managebac:reopenBlocked", "managebac:confirmSchoolSetup",
      "cloudConnections:save", "cloudConnections:disconnect",
    ],
    reach: user("Connecting a service goes through its own sign-in, which only the user completes."),
  },
  {
    id: "connections.cloud_link",
    area: "connections",
    title: "Link an artifact to Notion or Google",
    description: "Import a Notion page or a Google Docs, Sheets or Slides file into Spectra, send an artifact to one of those services, or remove a link.",
    keywords: ["notion", "google docs", "google sheets", "google slides", "import from notion", "export to google", "unlink"],
    server: ["cloudConnections:link", "cloudConnections:unlink"],
    reach: user("The page or file is picked in Notion's or Google's own picker, which only the user opens."),
  },
  {
    id: "connections.cloud_sync_now",
    area: "connections",
    title: "Sync with Notion or Google now",
    description: "Sync a linked artifact with its Notion page or its Google or Microsoft file now: artifactId.",
    keywords: ["sync notion", "sync google", "not updating", "resync"],
    server: ["cloudConnections:syncNow"],
    reach: tool("sync_linked_artifact", { appCommand: "sync_linked_artifact", example: { artifactId: "a1" } }),
  },

  {
    id: "connections.account",
    area: "connections",
    title: "Change an account's name, colour or what Spectra uses",
    description: "Rename a connected account, give it one of the six colours, switch an ability (files, calendar, mail, tasks) on or off, or sync everything that comes through it now.",
    keywords: ["rename account", "account colour", "turn off calendar", "stop using mail", "sync google now", "sync onedrive"],
    server: ["cloudConnections:rename", "cloudConnections:setColour", "cloudConnections:setAbility", "cloudConnections:syncConnection"],
    reach: user("These are on the account's own page in Connections; switching an ability on goes through the provider's consent, which only the user completes."),
  },
  {
    id: "connections.sources",
    area: "connections",
    title: "Fix or switch what a synced folder comes through",
    description: "Start a stopped folder walk again, look in a synced OneDrive or Drive folder for new files now, choose which big folders set aside come in, keep files that lost access as Spectra's own, pick which computer or account saves a synced folder's changes, or switch it back to an account used before.",
    keywords: ["try again", "keep in spectra", "lost access", "switch account", "switch back", "which computer saves", "route", "check for new files", "folders set aside"],
    server: ["connectionDetails:retryWalk", "connectionDetails:keepLostInSpectra", "sources:chooseWriter", "sources:switchBack", "sourceMounts:startLook", "asideFolders:answer"],
    reach: user("These are on the account's row in Connections and in a folder's details, where the consequences are shown before anything changes."),
  },

  // Sharing
  {
    id: "sharing.audience",
    area: "sharing",
    title: "Choose a space's sharing audience",
    description: "Choose whether everyone can edit, whether new artifact is shared, which works share access, and which class or space is linked.",
    server: ["sharingPeople:setEveryoneCanEdit", "workspaceSharing:setShareNewWork", "workspaceSharing:setWorksShared", "workspaceSharing:link", "workspaceSharing:unlink", "workspaceSharing:inviteClass"],
    reach: user("Changing an entire audience or the default access of future artifact requires the user's own choice in sharing settings. Spectra can propose individual invitations through share."),
  },
  {
    id: "sharing.change",
    area: "sharing",
    title: "Share with people",
    description: "Invite someone to view or edit an artifact, space, agent, whole folder or work, change their access or remove it.",
    keywords: ["invite", "access", "collaborate", "permission"],
    ui: ["app.sharing.change"],
    server: ["authority:invite", "authority:changeAcceptedLevel", "authority:revoke"],
    reach: tool("share", { appCommand: "change_sharing", example: { action: "invite", resourceType: "artifact", resourceId: "wx1", subjectId: "acct2", level: "read" } }),
  },
  {
    id: "sharing.places",
    area: "sharing",
    title: "Put things in a shared folder, work or space",
    description: "Put something of the user's in a folder, work or space someone shared, keep one thing private there, share it again, or leave the place.",
    keywords: ["shared folder", "shared work", "keep private", "only me", "leave folder", "stop sharing mine"],
    server: ["sharedPlaces:put", "sharedPlaces:takeOut", "sharedPlaces:setPrivate", "sharedPlaces:leave", "sharedPlaces:seen", "workUnits:setLinkPrivate"],
    reach: user("What of theirs the others can open is the person's own choice, made with Add, Keep private and Leave on the shared folder or work. What Spectra adds to a shared work stays private to them until they share it."),
  },
  {
    id: "sharing.invitations",
    area: "sharing",
    title: "See invitations waiting for you",
    description: "See what other people shared with the user that waits for their answer: artifacts, spaces, agents, folders or works.",
    keywords: ["invited me", "shared with me", "pending invitations"],
    reach: tool("read_share_invitations"),
  },
  {
    id: "sharing.respond",
    area: "sharing",
    title: "Accept or decline a share",
    description: "Accept or decline an artifact someone shared with the user.",
    keywords: ["accept invitation", "decline invitation", "invitation sent to me", "join shared artifact"],
    server: ["authority:acceptShareInvitation", "authority:declineShareInvitation"],
    reach: tool("respond_to_share", { appCommand: "respond_share_invitation", example: { invitationId: "i1", response: "accept" } }),
  },
  {
    id: "sharing.send_copy",
    area: "sharing",
    title: "Send a copy",
    description: "Send people or a class a copy of an artifact as it is now, send a newer version, or unsend it.",
    keywords: ["send a copy", "send to class", "hand out", "newer version", "unsend"],
    server: ["sentCopies:send", "sentCopies:sendNewVersion", "sentCopies:unsend"],
    reach: user("Who receives a copy is the person's own choice, made in the share sheet."),
  },
  {
    id: "sharing.shared_with_me",
    area: "sharing",
    title: "Keep or remove a copy sent to you",
    description: "Keep a copy someone sent, so it is the user's own to edit in their Library, or take it out of Shared with me: action keep or remove, sentCopyId from read_shared_with_me.",
    keywords: ["shared with me", "make it mine", "keep copy", "sent to me"],
    server: ["sentCopies:markOpened", "sentCopies:keep", "sentCopies:removeFromShared", "sentCopies:putBack"],
    reach: tool("answer_sent_copy", { appCommand: "answer_sent_copy", example: { action: "keep", sentCopyId: "c1" } }),
  },
  {
    id: "sharing.read_shared_with_me",
    area: "sharing",
    title: "See what was shared with you",
    description: "What others shared with the user or sent them a copy of, with who from and the ids to open or keep it.",
    keywords: ["shared with me", "sent to me", "who shared", "received"],
    reach: tool("read_shared_with_me", { appCommand: "read_shared_with_me", example: {} }),
  },
  {
    id: "sharing.assign",
    area: "sharing",
    title: "Assign work to a class",
    description: "Give a class or group an artifact to complete, with instructions and a due time; edit, remind or remove it.",
    keywords: ["assign", "homework", "assignment", "due", "remind class"],
    server: ["assignments:create", "assignments:update", "assignments:remove", "assignments:remind", "assignments:markSeen"],
    reach: user("Setting work for other people is the leader's own act, from Assign to."),
  },
  {
    id: "sharing.hand_in",
    area: "sharing",
    title: "Hand in an assignment",
    description: "Open an assignment to get your own copy, hand it in, or take it back before it is returned.",
    keywords: ["hand in", "submit", "turn in", "take back"],
    server: ["assignments:open", "assignments:handIn", "assignments:takeBack", "assignments:markReturnSeen"],
    reach: user("Handing in is the member's own act, from the bar on their copy."),
  },
  {
    id: "sharing.return",
    area: "sharing",
    title: "Return a hand-in",
    description: "Give a hand-in back with a score and a few words of feedback.",
    keywords: ["return", "grade", "feedback", "mark"],
    server: ["assignments:giveBack"],
    reach: user("Feedback on someone's work is the leader's own words."),
  },
  {
    id: "sharing.join_school",
    area: "sharing",
    title: "Join a school",
    description: "Accept an invitation to join a school.",
    server: ["memberships:acceptInvitation"],
    reach: user("Joining a school changes the account itself, its school and who administers it. Only the user accepts that, from the invitation."),
  },
  {
    id: "sharing.read",
    area: "sharing",
    title: "See who can open an artifact",
    description: "See who is invited to an artifact, space or agent, who reaches it through a shared space, any access exceptions, and its public links.",
    keywords: ["who has access", "shared with", "collaborators", "invitations", "public link"],
    reach: tool("read_sharing", { example: { resourceType: "artifact", resourceId: "wx1" } }),
  },
  {
    id: "sharing.withdraw_invitation",
    area: "sharing",
    title: "Withdraw an invitation",
    description: "Withdraw a sharing invitation nobody has accepted yet.",
    keywords: ["cancel invite", "invite already sent", "uninvite", "pending"],
    server: ["authority:revokePendingInvitation"],
    reach: tool("share", { fixed: { action: "withdraw_invitation" }, appCommand: "change_sharing", example: { resourceType: "artifact", resourceId: "wx1", invitationId: "inv1" } }),
  },
  {
    id: "sharing.exceptions",
    area: "sharing",
    title: "Set an access exception",
    description: "Stop one member of a shared space from opening a single artifact, or let them only view it; or lift that exception.",
    keywords: ["exclude", "hide from", "view only", "restrict", "deny"],
    server: ["authority:setArtifactException", "authority:clearArtifactException"],
    reach: tool("share", { fixed: { action: "set_exception" }, appCommand: "change_sharing", example: { resourceType: "artifact", resourceId: "wx1", accountId: "acct2", effect: "restrict" } }),
  },
  {
    id: "sharing.public_link",
    area: "sharing",
    title: "Make or turn off a public link",
    description: "Make a read-only link anyone can open, or turn one off. Only the user sees the link's address.",
    keywords: ["public", "publish", "anyone with the link", "link sharing"],
    server: ["authority:createPublicLink", "authority:revokePublicLink"],
    reach: tool("share", { fixed: { action: "create_public_link" }, appCommand: "change_sharing", example: { resourceType: "artifact", resourceId: "wx1", expiresInDays: 30 } }),
  },

  // ManageBac
  {
    id: "managebac.sync",
    area: "managebac",
    title: "Sync ManageBac",
    description: "Refresh school records from ManageBac: deadlines, class resources, timetable, classes or CAS.",
    keywords: ["school", "refresh", "deadlines", "update"],
    ui: ["app.managebac.sync"],
    server: ["managebac:requestAiRefresh"],
    reach: tool("managebac", { fixed: { action: "sync" }, appCommand: "trigger_managebac_sync", example: { purpose: "upcoming_deadlines" } }),
  },
  {
    id: "managebac.select_classes",
    area: "managebac",
    title: "Choose ManageBac classes",
    description: "Choose which ManageBac classes sync into Spectra.",
    keywords: ["subjects", "courses"],
    ui: ["app.managebac.select-classes"],
    server: ["managebac:setSelectedClasses"],
    reach: tool("managebac", { fixed: { action: "select_classes" }, appCommand: "select_managebac_classes", example: { classIds: ["c1"] } }),
  },
  {
    id: "managebac.import_resource",
    area: "managebac",
    title: "Import a school resource",
    description: "Copy a resource from a ManageBac class shelf into the Library, as an editable artifact when it is an Office file.",
    keywords: ["class shelf", "worksheet", "teacher file", "download", "copy into library"],
    ui: ["app.managebac.import-resource"],
    server: ["managebac:beginResourceImport"],
    reach: tool("managebac", { fixed: { action: "import_resource" }, appCommand: "import_managebac_resource", example: { resourceId: "r1" } }),
  },
  {
    id: "managebac.mapping",
    area: "managebac",
    title: "Change ManageBac mapping",
    description: "Change how ManageBac records and periods map into Spectra.",
    ui: ["app.managebac.mapping"],
    server: ["managebac:upsertCalendarPeriodMap", "managebac:removeCalendarPeriodMap", "managebac:setOverlay", "managebac:resolveConflict"],
    reach: user("Mapping changes use the dedicated school flow, where the user checks each record."),
  },
  {
    id: "managebac.class_workspaces",
    area: "managebac",
    title: "Class spaces",
    description: "Create, release or remove the spaces made for ManageBac classes.",
    server: ["managebac:materializeClassWorkspaces", "managebac:releaseClassWorkspaces"],
    reach: tool("managebac", { fixed: { action: "create_class_workspaces" }, appCommand: "manage_class_workspaces", example: { classIds: ["c1"] } }),
  },
  {
    id: "managebac.purge_class_workspaces",
    area: "managebac",
    title: "Remove auto-created class spaces",
    description: "Remove every space Spectra made automatically for ManageBac classes.",
    server: ["managebac:purgeAutoCreatedClassWorkspaces"],
    reach: user("It removes every auto-created class space at once, behind a phrase the user types on the ManageBac page. Spectra releases class spaces one class at a time with the managebac tool."),
  },
  {
    id: "managebac.sync_preferences",
    area: "managebac",
    title: "School sync preferences",
    description: "Choose, per kind of school record and per class, whether ManageBac syncs automatically, on demand or not at all.",
    keywords: ["school", "sync", "automatic", "manual", "off"],
    server: ["school:setMode", "school:setClassOverride"],
    reach: tool("managebac", { fixed: { action: "set_sync_mode" }, appCommand: "set_school_sync_mode", example: { kind: "grades", mode: "manual" } }),
  },
  {
    id: "managebac.sync_now",
    area: "managebac",
    title: "Sync school records now",
    description: "Refresh school records from ManageBac now, the kind that is wanted: purpose, as Sync ManageBac.",
    server: ["school:syncNow", "school:countSyncNow"],
    reach: tool("managebac", { fixed: { action: "sync" }, appCommand: "trigger_managebac_sync", example: { purpose: "upcoming_deadlines" } }),
  },
  {
    id: "managebac.school_files",
    area: "managebac",
    title: "School files",
    description: "Remove a dropbox or task file kept from ManageBac.",
    server: ["school:removeSchoolFile"],
    reach: user("Removing a kept school file is the student's choice on the School page."),
  },
  {
    id: "managebac.school_task",
    area: "managebac",
    title: "A school task",
    description: "Tick a school task off, keep the user's own notes on it, or make a plan for it: action done, edit {notes} or make_plan, with itemId its recordId. Nothing is handed in and ManageBac is not changed.",
    keywords: ["deadline", "homework", "done", "plan"],
    server: ["school:setTaskDone", "school:setTaskNotes", "school:makeTaskPlan"],
    reach: tool("calendar", { fixed: { action: "done" }, appCommand: "complete_calendar_block", example: { itemId: "r1" } }),
  },
  {
    id: "managebac.task_move_undo",
    area: "managebac",
    title: "Put school tasks back in the Library",
    description: "Undo the move that took ManageBac task works out of the Library, within 30 days.",
    keywords: ["undo", "library", "tasks", "restore"],
    server: ["taskMoves:undo"],
    reach: user("It reverses a move across the whole Library, from Settings › Storage or the note that announced the move."),
  },
  {
    id: "managebac.cas",
    area: "managebac",
    title: "CAS reflections and evidence",
    description: "Write or delete a CAS reflection, set its learning outcomes, or attach evidence.",
    keywords: ["cas", "creativity", "activity", "service", "reflection"],
    server: ["school:saveCasReflection", "school:deleteCasReflection", "school:setCasOutcomes", "school:beginCasEvidenceUpload", "school:attachCasEvidence"],
    reach: user("CAS reflections must be the student's own words under IB rules. Spectra can help think one through in a document, but only the student saves it."),
  },

  // Memory
  {
    id: "memory.remember",
    area: "memory",
    title: "Remember something",
    description: "Save or correct something lasting about the user.",
    keywords: ["note", "keep in mind", "preference"],
    ui: ["app.memory.write"],
    server: ["spectraMemory:update"],
    reach: tool("update_memory", { example: { file: "preferences", add: "Everywhere: prefers short answers." } }),
  },
  {
    id: "memory.forget",
    area: "memory",
    title: "Forget a memory",
    description: "Erase one saved memory for good when the user asks Spectra to forget it.",
    keywords: ["forget", "erase memory", "delete memory"],
    server: ["spectraMemory:update"],
    reach: tool("update_memory", { example: { file: "topic", slug: "mit-interview", remove: true } }),
  },
  {
    id: "memory.manage",
    area: "memory",
    title: "Clear, dispute or configure memory",
    description: "Clear every memory at once, flag one as disputed or change what Spectra may remember.",
    server: ["memory:clearAll", "memory:setDisputed", "memory:updatePreferences"],
    reach: user(
      "What Spectra may keep is the user's choice: clearing everything takes typed confirmation and memory settings are Spectra's own permissions. Spectra revises a wrong memory or forgets one instead of disputing it.",
    ),
  },

  // Agents
  {
    id: "agents.use",
    area: "agents",
    title: "Hand the conversation to an agent",
    description: "Hand the conversation to one of Spectra's own agents (Memory, a Marker) or the user's agents, or back to Spectra.",
    reach: tool("hand_off"),
  },
  {
    id: "agents.releases",
    area: "agents",
    title: "Read an agent's releases",
    description: "See an agent's releases, who each one reaches, and whether its current draft passed its checks.",
    keywords: ["release history", "live version", "checks", "evaluation"],
    reach: tool("read_agent_releases", { example: { agentId: "ag1" } }),
  },
  {
    id: "agents.release",
    area: "agents",
    title: "Release an agent",
    description: "Release an agent's current draft to yourself or to everyone who can use it, take a staged release live, roll back to an earlier release or suspend one.",
    keywords: ["publish agent", "make private", "release privately", "promote", "roll back", "suspend", "go live"],
    server: ["spectraArtifacts:publishAgent", "spectraArtifacts:manageAgentRelease"],
    reach: tool("release_agent", { appCommand: "release_agent", example: { agentId: "ag1", action: "release_private" } }),
  },
  {
    id: "agents.checks",
    area: "agents",
    title: "Run an agent's checks",
    description: "Run an agent draft's evaluation checks, which publishing it to everyone needs.",
    keywords: ["evaluate", "test agent", "run checks", "evals"],
    server: ["agents:beginEvalRun", "agents:settleEvalRun", "agents:admitModelWork", "agents:recordModelWork"],
    reach: tool("run_agent_checks", { appCommand: "run_agent_checks", example: { agentId: "ag1" } }),
  },
  {
    id: "agents.bench_run",
    area: "agents",
    title: "Try an agent on the bench",
    description: "Ask an agent's draft, or one of its releases, a question on the bench and read its answer.",
    keywords: ["bench", "try agent", "test question", "ask my agent", "compare with release"],
    server: ["agents:recordBenchRun"],
    reach: tool("run_agent_bench", { appCommand: "run_agent_bench", example: { agentId: "ag1", prompt: "Mark my essay" } }),
  },
  {
    id: "agents.bench_read",
    area: "agents",
    title: "Read an agent's bench",
    description: "See the tests kept from an agent's bench and its recent bench answers.",
    keywords: ["bench tests", "saved tests", "bench answers"],
    reach: tool("read_agent_bench", { example: { agentId: "ag1" } }),
  },
  {
    id: "agents.bench_save_test",
    area: "agents",
    title: "Keep a bench question as a test",
    description: "Keep a bench question as one of an agent's tests, with what a good answer must or must not say, or change a kept test.",
    keywords: ["save test", "keep as test", "must include", "must not say", "regression"],
    server: ["agents:saveBenchCase"],
    reach: tool("save_agent_bench_case", {
      appCommand: "save_agent_bench_case",
      example: { agentId: "ag1", prompt: "Mark my essay", mustInclude: ["one next step"] },
    }),
  },
  {
    id: "agents.bench_remove_test",
    area: "agents",
    title: "Remove a bench test",
    description: "Delete one of the tests kept from an agent's bench, so its checks no longer include it.",
    keywords: ["delete test", "drop test"],
    server: ["agents:removeBenchCase"],
    reach: tool("remove_agent_bench_case", { appCommand: "remove_agent_bench_case", example: { agentId: "ag1", caseId: "case1" } }),
  },
  {
    id: "agents.compile",
    area: "agents",
    title: "Compile an agent in the Foundry",
    description: "Compile an agent's skills, routing and release notes from its mission, answers and sources in the Foundry.",
    keywords: ["compile", "foundry", "skills", "draft skills", "routing"],
    server: ["agents:beginCompilerJob", "agents:updateCompilerJob", "agents:cancelCompilerJob"],
    reach: tool("compile_agent", { appCommand: "compile_agent", example: { agentId: "ag1" } }),
  },
  {
    id: "agents.approve_skills",
    area: "agents",
    title: "Approve an agent's drafted skills",
    description: "Approve the skills the Foundry drafted for an agent, with its compiled routing and release notes.",
    keywords: ["approve skills", "accept skills", "drafted skills"],
    reach: tool("approve_agent_skills", { example: { agentId: "ag1" } }),
  },
  {
    id: "agents.manage",
    area: "agents",
    title: "Follow or improve agents",
    description: "Follow an agent, add a public one, rate its answers or accept an improvement.",
    server: ["agents:follow", "agents:submitFeedback", "agents:proposeImprovement", "agents:decideImprovement", "spectraArtifacts:addPublicAgent"],
    reach: user("Following an agent, rating its answers and accepting an improvement are the user's own judgment of it. Spectra builds agents as work with create_artifact and edit_artifact."),
  },

  // Study
  {
    id: "study.practice",
    area: "study",
    title: "Practise a quiz or deck",
    description: "Answer quiz questions, submit an attempt or review flashcards.",
    server: ["quizPractice:*", "flashcardStudy:*"],
    reach: user("These are the learner's own answers. Spectra answering them would fake the learner's progress."),
  },

  // School
  {
    id: "school.administration",
    area: "school",
    title: "School administration",
    description: "School profile, members, groups, announcements, feedback, incidents, limits and data requests.",
    server: ["administration:*", "schools:*", "memberships:invite", "limits:add", "limits:end", "limits:askForMore", "feedbackInbox:setStatus", "platformControls:setStopped", "bridgeGate:setReleasePolicy"],
    reach: user("School administration belongs to school admins in the admin console. Spectra AI acts for one person's own account."),
  },
];

/**
 * Public Convex functions that are not user actions: protocols, the AI's own
 * run machinery, uploads and housekeeping. Each says why.
 */
const DEVICE_WORK_PLUMBING = "Moving and backing up work on this computer is the owner's own choice on the Devices page; the AI writes to device work through its normal artifact tools.";

const SYNC_ANSWER_IS_THE_OWNERS =
  "Whether a delete or move reaches someone's computer is asked of them once and answered only by them, never on their behalf.";

export const SERVER_PLUMBING: Readonly<Record<string, string>> = {
  "syncSettings:answerQuestion": SYNC_ANSWER_IS_THE_OWNERS,
  "syncDecisions:answer_": SYNC_ANSWER_IS_THE_OWNERS,
  "sourceDeletes:*":
    "A delete held from a synced source is settled by its owner in the Library's notice; the AI restores from Trash through the library commands.",
  "assistantGrants:*":
    "Lets ChatGPT or Claude in and keeps track of what they asked for (docs/MCP.md, a local trial). Only the person connects or disconnects an assistant.",
  "agentSessions:record": "The run notes which conversation on the computer a thread goes on in; nobody asks for it.",
  "agentSessions:setAgentProject": "The server notes the project a thread has open; the AI opens one with open_code.",
  "agentSessions:setAgentMode": "How much Codex or Claude may do without asking is only the person's to change.",
  "agentSessions:forgotten": "Spectra for desktop says it deleted the copy of a thread that was deleted here.",
  "aiUsage:wantPrices": "Asks for prices nobody has read yet, for the use shown on the Code page.",
  "codeProjects:open": "A person opens a project on the Code page; the AI opens one with open_code.",
  "codeProjects:set": "The AI sets how a project starts with code_project, and the server notes its folder and its repository. The mode is only the person's.",
  "github:setAttribution": "Whether Spectra is named in their commits and pull requests is only the person's choice.",
  "github:disconnect": "Only the person connects or disconnects GitHub.",
  "helpers:ask": "How a chat gives a job to a helper (docs/ai/HARNESS.md, \"Helpers\"); the run calls it, and how many work at once is kept there.",
  "helpers:answer": "A chat's answer to what its helper asked; what only the person may allow is refused there.",
  "helpers:asks": "A helper stopped with a question, told to the chat it works for.",
  "helpers:begun": "The server notes that a helper has started or gone on.",
  "helpers:letGo": "A helper that waits for a place gives up its turn, when it is stopped.",
  "helpers:report": "Brings a helper's answer back to its chat; only its own finished run is reported.",
  "workUnits:create": "Made-up works for testing the outside assistants (docs/product/WORK.md).",
  "workUnits:removeFixtures": "Takes the made-up works away again.",
  "spectraWorkspaces:undoFromNodes": "Undo on the notice after something was made a space; the AI's own changes are undone with its run.",
  "cloudConnections:catchUp": "Opening Spectra asks each connected drive once what changed; nobody chooses it.",
  "proposals:undo": "Undo of the person's answer to a proposal; the AI's own acceptance is undone with its run.",
  "proposals:setUp": "How ChatGPT or Claude draws what it already knows the first time (docs/product/PROPOSALS.md); Spectra's own AI makes the same things with their own commands.",
  "proposals:keepLook": "What a look through something new found (docs/product/PROPOSALS.md, \"When something new comes in\"); asked in a thread, the AI proposes or makes the same with its own commands.",
  "contextLooks:*": "What the last look through something new read; nobody chooses it.",
  "backgroundWork:*": "The queue behind what Spectra does by itself (docs/workspace/06-data.md, \"Background work\"): it tells itself of news and of being opened; nobody chooses it.",
  "aiModels:note": "What Claude Code or Codex said of its models and what is left, written down by the server that heard it.",
  "aiModels:putFamilies": "Only Spectra's operators put a newer list of model families on the server.",
  "limitWaits:begin": "Written by a run as it stops at a limit nobody else could take over from.",
  "limitWaits:goOnThen": "\"Go on at 20:00\" is the person's own press under a reply that stopped at a limit.",
  "modelBackends:tryNow": "Spectra's operators, or the server after a top-up: which provider answers as Spectra AI is never a person's or an AI's choice.",
  "spectraTalks:save": "The run keeps the chat as Spectra AI was sent it, so the next answer goes on from there.",
  "schedules:prepare": "How a schedule's run begins, asked by the server that runs it.",
  "finishedWorks:claim": "The Passport asks for the finished works that have no sentences yet, so they are written once.",
  "finishedWorks:tell": "Keeps the sentences written about a finished work; only the first ones are kept.",
  "schedules:report": "How a schedule's run ends: its own finished answer is kept.",
  "mailWork:keepReply": "How an answer written in the background is kept ready; it is never sent, and only the person opens it.",
  "proposals:look": "Home looks once a day for artifacts that belong together; it asks no model and only offers a card.",
  "sourceMounts:*": "Bookkeeping for a cloud folder the Add sheet's Sync brought in; what it does is that Sync command's.",
  "cloudConnections:opened": "Opening a linked work checks its Notion page or Google file once; it changes nothing by itself.",
  "cloudGateway:*": "The app server's signed door for connector syncs; nothing a person or the AI calls.",
  "calendarLayers:checkOnOpen": "Opening the Calendar asks stale outside calendars to sync once; it changes nothing by itself.",
  "mailStore:keepOlder": "Scrolling further down the inbox asks for the next older ten emails to be kept; nothing the person chooses.",
  "mail:checkOnOpen": "Opening Mail notes when the inboxes were last looked at; it changes nothing the person sees.",
  "mail:noteUnread": "Keeps the rail's unread count in step with what Outlook says; it changes nothing by itself.",
  "mail:keepDigest": "Keeps what inbox sorting found, after the person switched sorting on.",
  "activityCounts:begin": "Opening Your activity starts its counting; it changes nothing the person made.",
  "activity:beat": "An open page saying it is in use, for the platform's counts of who uses Spectra.",
  "telemetry:readToken": "Signs the ten-minute token a usage or Costs page reads the telemetry service with; it changes nothing.",
  "workspaceMotifs:forName": "Draws the cover while someone types a new space's name; it changes nothing.",
  "semantic:rankTexts":
    "Ranks Settings rows by meaning for the Settings search field; reads no tables. The AI changes settings through its own commands.",
  "spectraArtifactLinks:establish":
    "Keeps the links an artifact's own references imply; Spectra links work through spectraArtifactLinks:create.",
  "deviceWorks:choose": DEVICE_WORK_PLUMBING,
  "deviceWorks:sayComputers": DEVICE_WORK_PLUMBING,
  "deviceWorks:awaitDevice": DEVICE_WORK_PLUMBING,
  "deviceWorks:mayGoOnline": DEVICE_WORK_PLUMBING,
  "sharedPlaces:sendOnline": DEVICE_WORK_PLUMBING,
  "deviceWorks:stopAwaiting": DEVICE_WORK_PLUMBING,
  "deviceWorks:adoptRestored": DEVICE_WORK_PLUMBING,
  "deviceWorks:touch": DEVICE_WORK_PLUMBING,
  "deviceWorks:finishCreate": DEVICE_WORK_PLUMBING,
  "deviceWorks:movedToDevice": DEVICE_WORK_PLUMBING,
  "deviceWorks:movedToCloud": DEVICE_WORK_PLUMBING,
  "deviceWorks:backupUploadUrl": DEVICE_WORK_PLUMBING,
  "deviceWorks:recordBackup": DEVICE_WORK_PLUMBING,
  "stagedUploads:begin": "Carries a request too large for the server's body limit; what it does is the request's own command.",
  "stagedUploads:claim": "Carries a request too large for the server's body limit; what it does is the request's own command.",
  "stagedUploads:done": "Carries a request too large for the server's body limit; what it does is the request's own command.",
  "deviceWorks:deleteBackups": DEVICE_WORK_PLUMBING,
  "deviceMoves:*": DEVICE_WORK_PLUMBING,
  "deviceMoveContent:*": DEVICE_WORK_PLUMBING,
  "landingRequests:submit": "The public landing page's request form; nobody is signed in there.",
  "landingRequests:takeInvite": "The public landing page's letter to a school counts how many an address has had; the server asks, and nobody is signed in there.",
  "landingRequests:giveBackInvite": "Undoes that count when the letter couldn't be sent; only the server asks.",
  "landingRequests:setStatus": "Operators triage landing page requests from the admin page.",
  "landingRequests:recordSignIn": "The server records a sign-in from someone with no school so operators can reach them; nobody asks for it.",
  "landingRequests:setMySchool": "The no-school screen saves which school a signed-in person says they are from, for operators; it happens before any space or AI exists for them.",
  "memberships:acceptMyInvitation": "The no-school screen takes up an invitation already waiting for the person's own email; there is nothing to choose, so nobody asks for it.",
  "orgTree:setColor": "A folder's colour is a person's own visual choice, made from the Library's menu.",
  "orgTree:seenReturned": "Opening a folder marked \"New files\" clears the mark; it is the Library noting what the person saw.",
  "memory:remember": "The older memory store, kept for settings; the AI writes its notes through update_memory.",
  "memory:correct": "The older memory store, kept for settings; the AI writes its notes through update_memory.",
  "memory:forget": "The older memory store, kept for settings; the AI writes its notes through update_memory.",
  "spectraHarness:takeSteers": "The run loop collects messages the user sent while it worked.",
  "spectraHarness:discardCheckpoint": "The run loop drops a resume checkpoint it no longer needs.",
  "deviceJobs:*": "How a run hands something to the person's own device and hears the answer; the tools that need one (run_python, view_pages, print) ask through it.",
  "ran:note": "A run or a schedule writes down what ran by itself, for its line in the trace and the list in Settings.",
  "spectraRunUndo:trashMade": "Undo puts what a command made on the way, a plan or a kept copy, in the Trash.",
  "spectraRunUndo:bringBackCalendarItem": "Undo puts back calendar events the run removed.",
  "spectraRunUndo:putBackCopiedItem": "Undo puts a copied calendar item back to how it was before the run copied over it.",
  "spectraRunUndo:recordReversal": "Records a completed conversational Undo for the current run after checking the prior run's reversal.",
  "spectraRunUndo:restoreSettingsLayer": "Undo puts back settings the run changed.",
  "spectraMemory:clear": "Settings clears the AI's notes on the user's own request.",
  "spectraMemory:editDraft": "The person checks a passport's notes before they are saved; the AI only fills the draft.",
  "spectraMemory:saveDraft": "The person checks a passport's notes before they are saved; the AI only fills the draft.",
  "spectraMemory:setAiApps": "Setup notes which AI apps the person uses, so the import step offers those first; it moves no notes.",
  "spectraArtifacts:adoptImportedContent": "Finishes a connector import that was too big to make in one write; the AI imports through the library's import commands.",
  "spectraMemory:undoDraft": "The person checks a passport's notes before they are saved; the AI only fills the draft.",
  "spectraMemory:discardDraft": "The person checks a passport's notes before they are saved; the AI only fills the draft.",
  "firstRun:reach": "Counts a first-run milestone once, as a telemetry line; nothing is stored.",
  "artifactAssets:*": "Upload protocol for artifact assets.",
  "artifactContent:*": "Upload protocol for artifact content.",
  "artifactEmbeds:confirmPlacement": "Confirms a provisional placement against the saved version that holds it; the change-group writer does this for Spectra's own placements.",
  "artifactEmbeds:migrateLegacy": "Upgrades an older embed node when the document opens.",
  "artifactEmbeds:copyInto": "Copying what holds an embed copies the embed too; the AI places one with insert_reference.",
  "artifactEmbeds:removeMany": "Editors keep embed rows in step when several nodes are deleted at once.",
  "artifactEmbeds:restore": "Editors bring an embed row back when the user undoes deleting its node.",
  "artifactIntakeActions:*": "Upload verification.",
  "artifactUserStates:*": "Per-user view state the editors save as they are used.",
  "bridge:confirmPairing": "Bridge device protocol.",
  "bridge:disconnectSelf": "Bridge device protocol: the computer disconnecting itself.",
  "spectraRuns:markTabsSeen": "Island bookkeeping: which finished runs a person has already seen, kept across devices.",
  "spectraThreads:rewindThread": "Editing a past message from the composer; it drops later turns and the run that follows is the command.",
  "bridge:resumePairing": "Bridge device protocol.",
  "bridge:reportHealth": "Bridge device protocol.",
  "bridge:registerMount": "Bridge device protocol.",
  "bridgeFolders:*": "Bridge device protocol.",
  "bridgeStructure:*": "Bridge device protocol.",
  "bridgeSync:*": "Bridge device protocol.",
  "asideFolders:report": "The Bridge says which big folders it set aside; the person's answer is a command of its own.",
  "codeBackups:*": "The desktop app keeps a code project's backup up to date while the Code page is open; only its owner chooses a backup, on that page.",
  "calendar:ensureLegacyMigration": "One-time data migration.",
  "changeGroups:commitCurrent": "Saves edit history as the editors write.",
  "placement:guess": "Chooses the place Add starts from; the person changes it there, and Spectra files things with organize_library.",
  "suggestedEdits:offer": "How edit_artifact leaves its changes as suggestions; the run's own tools call it.",
  "suggestedEdits:settle": "The person's Accept or Decline on a suggested edit, never Spectra's.",
  "suggestedEdits:leaveWays": "Notes the ways to go on that were thought of while preparing suggestions, on a work that has none.",
  "suggestedEdits:lookedOver": "Notes which works were looked at while preparing suggestions, so none is looked at twice.",
  "dailyBriefs:claim": "Home's morning brief protocol: one writer per day.",
  "dailyBriefs:save": "Home's morning brief protocol: the written brief.",
  "dailyBriefs:mark": "Home's morning brief protocol: which suggestions the student has acted on.",
  "dailyBriefs:takeGoal": "One press on a goal of the Sunday review; Spectra starts works itself with the works tool.",
  "dailyBriefs:closeReview": "Puts the week's review away on Home; it changes no work.",
  "dailyBriefs:setSchedule": "Keeps the brief's wake-up schedule in step with the student's settings.",
  "taskMoves:begin": "Starts the one-time move of school tasks out of the Library when the app opens; it moves only what the student's own sync made.",
  "taskMoves:notice": "Closes the note about the task move once the student has seen it; it changes no work.",
  "school:dismissChanges": "Closes the note of what changed in School once the student has seen it; it changes no school data.",
  "school:syncStaleOnOpen": "Catches up Auto school syncs older than their cadence when the app opens; it queues only what the reader already chose.",
  "changeGroups:commitImport": "Saves edit history for imports.",
  "changeGroups:commitRestore": "A refusing tombstone for older clients; restores run through the signed artifactRestore admission, which restore_version calls.",
  "changeGroups:reconcileImports": "Saves edit history for imports.",
  "changeGroups:checkpointBeforeAi": "The checkpoint taken before Spectra edits.",
  "collaboration:*": "Live collaboration rooms.",
  "collaborationGatewayBridge:*": "Live collaboration gateway.",
  "identity:*": "Sign-in bookkeeping.",
  "desktopSignIn:*": "Signing Spectra for desktop in from the person's browser: the person confirms a code on both screens, never the AI.",
  "localStudentRehearsal:*": "Local-only rehearsal fixtures for development.",
  "managebac:replaceCapabilityManifest": "ManageBac sync protocol.",
  "managebac:claimScheduledSync": "ManageBac sync protocol.",
  "managebac:claimLoginSync": "Claims the one refresh associated with the user's sign-in; it is not a separate AI action.",
  "managebac:finishLoginSync": "Acknowledges completion of the refresh claimed during sign-in.",
  "managebac:connectorContext": "ManageBac sync protocol.",
  "managebac:checkUnchangedPass": "ManageBac sync protocol.",
  "managebac:beginSync": "ManageBac sync protocol.",
  "managebac:commitIdentityResolution": "ManageBac sync protocol.",
  "managebac:commitNormalizedPage": "ManageBac sync protocol.",
  "managebac:commitQuarantine": "ManageBac sync protocol.",
  "managebac:failSync": "ManageBac sync protocol.",
  "managebac:saveSchoolDays": "ManageBac sync protocol.",
  "managebac:suspendSync": "ManageBac sync protocol.",
  "managebac:completeSync": "ManageBac sync protocol.",
  "managebac:migrateSourceIdentityKeys": "One-time data migration.",
  "managebac:attachResourceImportArtifact": "Steps of a resource import the user started.",
  "managebac:completeResourceImport": "Steps of a resource import the user started.",
  "managebac:failResourceImport": "Steps of a resource import the user started.",
  "managebac:beginSchoolFileFetch": "Steps of a school file fetch the School sync started.",
  "managebac:attachSchoolFile": "Steps of a school file fetch the School sync started.",
  "managebac:failSchoolFileFetch": "Steps of a school file fetch the School sync started.",
  "memory:contextForRun": "Spectra's own run machinery.",
  "memory:recordRetrieval": "Spectra's own run machinery.",
  "memory:captureExplicitSignal": "Spectra's own run machinery.",
  "operatorSessions:*": "Platform operator sessions.",
  "orgTree:ensureAccountRoots": "Creates the account's library roots on first use.",
  "payloads:*": "Upload protocol.",
  "regionClaims:*": "Editing presence between collaborators.",
  "replicas:*": "Bridge replica protocol.",
  "secretBridge:read": "Server-side secret access for connectors.",
  "secretBridge:useForSchoolConnector": "Server-side secret access for connectors.",
  "secretBridge:status": "Server-side secret access for connectors.",
  "spectraApplicationWrites:*": "Spectra AI's own path to the commands in this catalog.",
  "spectraArtifactWrites:preparePlan": "Spectra's own run machinery.",
  "spectraArtifacts:createPending": "Spectra's own run machinery.",
  "spectraArtifacts:finalizePendingLive": "Spectra's own run machinery.",
  "spectraArtifacts:pausePendingForConflict": "Spectra's own run machinery.",
  "spectraArtifacts:patchPendingContent": "Spectra's own run machinery.",
  "spectraArtifacts:updateAiEffect": "Spectra's own run machinery.",
  "spectraArtifacts:stageAiPatch": "Spectra's own run machinery.",
  "spectraArtifacts:attachResearchEvidence": "Spectra's own run machinery.",
  "spectraArtifacts:discardPendingForRun": "Spectra's own run machinery.",
  "spectraArtifacts:pausePendingForApproval": "Spectra's own run machinery.",
  "spectraArtifacts:failPendingForRun": "Spectra's own run machinery.",
  "spectraArtifacts:settleStagedForRun": "Spectra's own run machinery.",
  "spectraArtifacts:markAiState": "Spectra's own run machinery.",
  "spectraArtifacts:ensurePersonalTimetable": "Creates the personal timetable on first use.",
  "spectraHarness:saveCheckpoint": "Spectra's own run machinery.",
  "spectraHarness:recordToolOperations": "Spectra's own run machinery.",
  "spectraHarness:queueSteer": "Delivers a message the user sent while Spectra worked.",
  "spectraHarness:ensureApproved": "Spectra's own run machinery.",
  "spectraHarness:handoff": "Spectra's own run machinery.",
  "spectraOperations:*": "Spectra's own operation journal.",
  "spectraRunContinuations:*": "Spectra's own run machinery.",
  "spectraRuns:scheduleExecution": "Spectra's own run machinery.",
  "spectraRuns:updateStatus": "Spectra's own run machinery.",
  "spectraRuns:appendEvent": "Spectra's own run machinery.",
  "spectraRuns:appendEvents": "Spectra's own run machinery.",
  "spectraRuns:claimExecution": "Spectra's own run machinery.",
  "spectraRuns:heartbeat": "Spectra's own run machinery.",
  "spectraRuns:reportUsage": "Spectra's own run machinery.",
  "aiCost:recordSideWork": "Spectra's own count of AI use.",
  "aiCost:beginSideWork": "Spectra's own count of AI use.",
  "spectraRuns:markTraceDegraded": "Spectra's own run machinery.",
  "spectraRuns:setSuggestedThreadMetadata": "Spectra's own run machinery.",
  "spectraRuns:patchResultCard": "Spectra's own run machinery.",
  "spectraRuns:resetForRetry": "Spectra's own run machinery.",
  "spectraRuns:setAgentRouting": "Spectra's own run machinery.",
  "spectraRuns:setBuiltinAgent": "Spectra's own run machinery.",
  "quizPractice:beginMarking": "Spectra's own quiz marking, signed by the server.",
  "quizPractice:recordMark": "Spectra's own quiz marking, signed by the server.",
  "spectraThreads:importConversation": "Reached through the Memory agent's bring_conversation tool during a passport run.",
  "spectraRuns:clearRetainedAgent": "Spectra's own run machinery.",
  "spectraRuns:setContextSnapshot": "Spectra's own run machinery.",
  "spectraRuns:setResearchEvidence": "Spectra's own run machinery.",
  "spectraRuns:beginRunAttachmentUpload": "Upload protocol for message attachments.",
  "spectraThreads:applyGeneratedMetadata": "Spectra's own run machinery.",
  "threadHistory:*": "Spectra's own run machinery: what a thread remembers for the AI answering in it.",
  "spectraThreads:createFromRun": "Spectra's own run machinery.",
  "spectraWorkspaces:createPending": "Spectra's own run machinery.",
  "agents:saveDraft": "The agent's page saving what the person teaches it as they answer; the AI teaches an agent through compile_agent and the other agent commands.",
  "spectraWorkspaces:finalizePending": "Spectra's own run machinery.",
  "spectraWorkspaces:pauseForApproval": "Spectra's own run machinery.",
  "spectraWorkspaces:resumePending": "Spectra's own run machinery.",
  "spectraWorkspaces:stageAiPatch": "Spectra's own run machinery.",
  "spectraWorkspaces:settleForRun": "Spectra's own run machinery.",
};

const BY_ID = new Map(COMMAND_CATALOG.map((command) => [command.id, command]));

export function catalogCommand(id: string): CatalogCommand | undefined {
  return BY_ID.get(id);
}

/** The catalog entry an app command (a button, a menu item, the command bar) runs. */
export function catalogCommandForApp(appCommandId: string): CatalogCommand | undefined {
  return COMMAND_CATALOG.find((command) => command.ui?.includes(appCommandId as `app.${string}`));
}

/** The catalog entry behind a server application command the AI sends. */
export function catalogCommandForApplicationCommand(command: string): CatalogCommand | undefined {
  return COMMAND_CATALOG.find((entry) => entry.reach.kind === "tool" && entry.reach.appCommand === command);
}

/** Which permission area each part of the catalog falls in (07, "Permissions"). */
const AREA_OF: Partial<Record<CommandArea, PermissionArea>> = {
  library: "library",
  work: "library",
  comments: "library",
  study: "library",
  agents: "library",
  calendar: "calendar",
  reminders: "calendar",
  schedules: "calendar",
  mail: "mail",
  connections: "connections",
  managebac: "connections",
  devices: "connections",
};

const fixedMatches = (fixed: Record<string, unknown> | undefined, args: Record<string, unknown>) =>
  !fixed || Object.entries(fixed).every(([key, value]) => args[key] === value);

/** What the tools that only read look into. Most run no action of the catalog, so nothing else says it. */
const READS_IN: Record<string, PermissionArea> = {
  list_library: "library",
  read_artifact: "library",
  view_board: "library",
  view_pages: "library",
  export_artifact: "library",
  show_work: "library",
  read_comments: "library",
  read_versions: "library",
  read_embeds: "library",
  read_sharing: "library",
  read_share_invitations: "library",
  read_shared_with_me: "library",
  read_agent_releases: "library",
  read_agent_bench: "library",
  read_calendar: "calendar",
  read_mail: "mail",
  read_school_data: "connections",
};

/** Tools that write where their part of the catalog says nothing of: a copy that is kept lands in the Library. */
const WRITES_IN: Record<string, PermissionArea> = { answer_sent_copy: "library" };

/**
 * The permission area a tool call falls in: what it reads, or the area of the
 * catalog action it runs, matched by the tool and its fixed arguments. None for
 * a tool outside them (settings has a row of its own; memory and to-dos none).
 */
export function permissionAreaForTool(tool: string, args: Record<string, unknown>): PermissionArea | undefined {
  const itself = READS_IN[tool] ?? WRITES_IN[tool];
  if (itself) return itself;
  // A command run by its id asks as the area it belongs to.
  if (tool === "run_command") return AREA_OF[(args.command as CatalogCommand | undefined)?.area as keyof typeof AREA_OF];
  const entries = COMMAND_CATALOG.filter((entry) => entry.reach.kind === "tool" && entry.reach.tool === tool);
  const match = entries.find((entry) => entry.reach.kind === "tool" && entry.reach.fixed && fixedMatches(entry.reach.fixed, args))
    ?? entries.find((entry) => entry.reach.kind === "tool" && !entry.reach.fixed);
  const area = (match ?? entries[0])?.area;
  return area ? AREA_OF[area] : undefined;
}

/**
 * Whether Spectra AI may run an app command, and why not. An app command with
 * no catalog entry is treated as prohibited, and the parity test fails on it.
 */
export function aiAuthorityForApp(appCommandId: string):
  | { aiAuthority: "allowed" }
  | { aiAuthority: "prohibited"; prohibitionReason: string } {
  const entry = catalogCommandForApp(appCommandId);
  if (!entry) return { aiAuthority: "prohibited", prohibitionReason: "This command is not in Spectra's command catalog." };
  return entry.reach.kind === "tool"
    ? { aiAuthority: "allowed" }
    : { aiAuthority: "prohibited", prohibitionReason: entry.reach.reason };
}

/** True when a public Convex function is covered by the catalog or the plumbing list. */
export function serverFunctionCoverage(name: string): { kind: "command"; id: string } | { kind: "plumbing"; reason: string } | null {
  const [moduleName] = name.split(":");
  const wildcard = `${moduleName}:*`;
  const entry = COMMAND_CATALOG.find((command) => command.server?.includes(name) || command.server?.includes(wildcard));
  if (entry) return { kind: "command", id: entry.id };
  const reason = SERVER_PLUMBING[name] ?? SERVER_PLUMBING[wildcard];
  return reason ? { kind: "plumbing", reason } : null;
}

/*
 * Editor commands (the artifact capabilities behind each studio's bar). Every
 * one that changes content is reached with edit_artifact, which writes the
 * whole authoring format of the type: a studio feature that changes work
 * (Designer is one) lands in that format too, so the model can do whatever the
 * bar can. The rest are only the user's; these
 * rules name which and why. They run in order and the first match wins.
 */
const ARTIFACT_RULES: ReadonlyArray<{ match: RegExp; reach: AiReach }> = [
  { match: /\.(undo|redo)$|\.history\.(undo|redo)$/, reach: user("Undo and redo step through the user's own edit history. Spectra changes artifacts forward with edit_artifact.") },
  { match: /\.(export|print|download)(\.|$)|\.export\.|\.print$/, reach: user("Exporting saves a copy to the user's device, which only the user's browser can do.") },
  { match: /\.import(\.|$)|\.files\.open$|\.add\.image$/, reach: user("Files come from the browser's file picker, which only the user can open.") },
  { match: /\.(present|presenter)(\.|$)|\.present$|\.rehearse$/, reach: user("Presenting is the user's own live performance.") },
  { match: /\.attempt\.|\.study\.|\.runtime\.interact$/, reach: user("These are the learner's own answers and study. Spectra doing them would fake the learner's progress.") },
  { match: /^code\.publish$/, reach: tool("publish_code", { fixed: { action: "publish" }, appCommand: "publish_code" }) },
  { match: /^code\.unpublish$/, reach: tool("publish_code", { fixed: { action: "unpublish" }, appCommand: "publish_code" }) },
  // A quiz opens and closes for attempts with edit_artifact's publish and unpublish.
  { match: /^agent\.private$/, reach: tool("release_agent", { fixed: { action: "release_private" }, appCommand: "release_agent" }) },
  { match: /\.clipboard\.|\.copyStyle$/, reach: user("It uses the user's clipboard.") },
  { match: /\.protect\.sheet$/, reach: user("Protection guards a sheet against edits, including Spectra's, so only the user sets it.") },
  {
    match: /^whiteboard\.fit$|^sheets\.format$|\.(view|zoom|navigate\.(find|outline)|layout\.(focus|pageCanvas|pagesSideBySide|previewReader)|panel|tool\.(select|hand)|stage\.(guides|grid)|accessibility\.readingOrder|transition\.native)(\.|$)|\.(pages|rail|files|questions|question\.details|cohort|attempts|preview|build|settings|progress|filters|find|today|previous|next|calendars|dismissed|competence|brief|refresh|browse|notes\.panel|comments|spellcheck|outline|sources\.open|design\.audit|library|explain|trace|summary|history|pivot|native|show|inspector|slidePreviews|notesPage|sources)$/,
    reach: user("It changes only what the user sees, not the artifact. Spectra reads work with read_artifact and shows it with open_in_spectra."),
  },
];

const EDIT_REACH: AiReach = { kind: "tool", tool: "edit_artifact" };

/** How Spectra AI reaches one editor command. */
export function artifactCapabilityReach(capabilityId: string): AiReach {
  return ARTIFACT_RULES.find((rule) => rule.match.test(capabilityId))?.reach ?? EDIT_REACH;
}
