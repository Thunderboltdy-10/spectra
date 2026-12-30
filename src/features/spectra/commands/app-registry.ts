import { BarChart3, Brain, Bot, BookOpen, CalendarDays, DatabaseZap, FileDown, FileUp, Trash2, FolderPlus, FolderTree, Laptop, LibraryBig, Link2, MapIcon, MessageSquare, MessageSquarePlus, Pause, RefreshCw, Settings2, Share2, ShieldAlert, SlidersHorizontal, Square, School, UserRoundX } from "@/components/icons/glyph-icons";
import * as z from "zod";
import type { Command, CommandContext, CommandEffectKind, CommandExecutionResult } from "./types";
import { applicationCapability } from "../capabilities";
import { PAGE_COMMANDS } from "../app-map";
import { PROFILES, PROFILE_WORDS } from "../../../../shared/permissions";

const PAGE_ICONS: Record<string, Command<unknown>["icon"]> = {
  home: MessageSquare,
  workspace: BookOpen,
  library: LibraryBig,
  calendar: CalendarDays,
  settings: Settings2,
  agents: Bot,
  school: School,
  "profile.analytics": BarChart3,
  profile: Brain,
};

const appContext = (ctx: CommandContext) => ctx.permissions.editable;
const enabled = (ctx: CommandContext) =>
  appContext(ctx)
    ? { state: "enabled" as const }
    : {
        state: "disabled" as const,
      reason: "Your current access is read-only.",
    };
const readable = () => ({ state: "enabled" as const });

function executeApp(commandId: string, ctx: CommandContext, params: unknown) {
  if (!ctx.executeApplicationCommand)
    throw new Error(`APPLICATION_COMMAND_DISPATCHER_UNAVAILABLE: ${commandId}`);
  return ctx.executeApplicationCommand(commandId, params);
}

function appCommand(
  input: Omit<Command<unknown>, "domain" | "availability" | "execute" | "priority"> & {
    availability?: Command<unknown>["availability"];
    priority?: Command<unknown>["priority"];
    executeApplication?: (ctx: CommandContext, params: unknown) => void | Promise<void | CommandExecutionResult>;
  },
): Command<unknown> {
  const { executeApplication, ...command } = input;
  const risk = input.risk ?? "safe";
  const id = input.id;
  const kind: CommandEffectKind = id.includes("open") || id.includes("navigate") || id.includes("page")
    ? (id.includes("open") && !id.includes("page") ? "open" : "navigate")
    : id.includes("toggle") || id.includes("continue")
      ? "toggle"
      : "mutate";
  return {
    ...command,
    domain: "app:product",
    // App commands are reached from the palette, not from a width-constrained
    // bar, so they have no shedding order of their own. "secondary" is the
    // honest default: present, not pinned.
    priority: input.priority ?? "secondary",
    effect: input.effect ?? {
      kind,
      confirmation: risk === "safe" ? "none" : risk === "confirm" ? "existing" : "required",
      outcome: `${input.title} reports a completed or truthful failed result.`,
    },
    visibility: input.visibility ?? "public",
    availability: input.availability ?? enabled,
    execute: executeApplication ?? ((ctx, params) => executeApp(command.id, ctx, params)),
  };
}

const APP_COMMAND_PRESENTATION: readonly Command<unknown>[] = [
  appCommand({
    id: "app.navigate",
    title: "Navigate Spectra",
    icon: MapIcon,
    description: "Navigate to a registered Spectra route or artifact target through the shared product path. Destination \"place\" opens any page, section or setting Ctrl+K lists, by its place id (a page id, `page#section`, or `setting:<label>`).",
    params: z.object({
      destination: z.enum(["library", "calendar", "settings", "workspace", "artifact", "place"]),
      targetId: z.string().trim().min(1).optional(),
    }),
    parameters: [
      {
        name: "destination",
        label: "Destination",
        kind: "select",
        required: true,
        options: [
          { value: "library", label: "Library" },
          { value: "calendar", label: "Calendar" },
          { value: "settings", label: "Settings" },
          { value: "workspace", label: "Space" },
          { value: "artifact", label: "Artifact" },
          { value: "place", label: "A page or setting" },
        ],
      },
      { name: "targetId", label: "Target ID", kind: "item", placeholder: "Optional artifact or space ID" },
    ],
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Navigate" } },
    defaultPlacement: { tab: "General", group: "Navigation", order: -1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "application-route" },
  }),
  // One "Open <page>" per member page, from the App Map.
  ...PAGE_COMMANDS.map((page, order) =>
    appCommand({
      id: page.id,
      title: page.title,
      icon: PAGE_ICONS[page.page.id] ?? MapIcon,
      description: page.description,
      presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: page.name } },
      defaultPlacement: { tab: "Navigation", group: "Pages", order },
      availability: readable,
      risk: "safe",
      undo: "none(explain)",
      parameters: [],
      choreography: { target: page.route },
    }),
  ),
  appCommand({
    id: "app.thread.open",
    title: "Open conversation",
    icon: MessageSquare,
    description: "Open one authorized conversation in the current conversation surface.",
    params: z.object({ threadId: z.string().trim().min(1) }),
    parameters: [{ name: "threadId", label: "Conversation", kind: "item", required: true }],
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Open conversation" } },
    defaultPlacement: { tab: "Navigation", group: "Conversations", order: 3 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "conversation-route" },
  }),
  appCommand({
    id: "app.chat.new",
    title: "Start a new thread",
    icon: MessageSquarePlus,
    description: "Open the chat page on a fresh thread.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "New thread" } },
    defaultPlacement: { tab: "Navigation", group: "Conversations", order: 0 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "conversation-route" },
  }),
  appCommand({
    id: "app.chat.continue",
    title: "Continue current conversation",
    icon: MessageSquare,
    description: "Keep the current conversation as the explicit continuation target.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Continue" } },
    defaultPlacement: { tab: "Navigation", group: "Conversations", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "conversation-route" },
  }),
  appCommand({
    id: "app.run.stop",
    title: "Stop current run",
    icon: Square,
    description: "Request a stop for the active run without changing committed work.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Stop run" } },
    defaultPlacement: { tab: "Navigation", group: "Run", order: 0 },
    availability: readable,
    risk: "confirm",
    undo: "none(explain)",
    choreography: { target: "conversation-route" },
  }),
  appCommand({
    id: "app.follow.stop",
    title: "Stop watching",
    icon: Square,
    description: "Take the page back from Spectra while it works. The work goes on.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Stop watching" } },
    defaultPlacement: { tab: "Navigation", group: "Run", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "application-route" },
  }),
  appCommand({
    id: "app.comments.open",
    title: "Open comments",
    icon: MessageSquare,
    description: "Open comments for the artifact currently mounted in the editor.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Comments" } },
    defaultPlacement: { tab: "Review", group: "Comments", order: 0 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "artifact-comments" },
  }),
  appCommand({
    id: "app.comments.add",
    title: "Add a comment",
    icon: MessageSquarePlus,
    description: "Add an anchored comment to the mounted artifact after you enter its text.",
    params: z.object({ artifactId: z.string().trim().min(1), body: z.string().trim().min(1).max(10_000), regionId: z.string().trim().min(1).optional() }),
    parameters: [{ name: "body", label: "Comment", kind: "textarea", required: true, placeholder: "Write a comment…" }],
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Add comment" } },
    defaultPlacement: { tab: "Review", group: "Comments", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "operation-inverse",
    choreography: { target: "artifact-comments" },
  }),
  appCommand({
    id: "app.library.import",
    title: "Add to the Library",
    icon: FileUp,
    description: "Open the Add sheet: files from this device, a computer or a cloud account, copied or synced.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Add" } },
    defaultPlacement: { tab: "Library", group: "Import", order: 0 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "library-import" },
  }),
  appCommand({
    id: "app.workspace.import",
    title: "Import a space",
    icon: FileUp,
    description: "Import a space from a Spectra export file.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Import space" } },
    defaultPlacement: { tab: "Library", group: "Import", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "workspace-import" },
  }),
  appCommand({
    id: "app.settings.toggle-continuation",
    title: "Toggle conversation continuation",
    icon: Settings2,
    description: "Change whether a new message continues the current conversation.",
    params: z.object({ value: z.boolean() }),
    parameters: [{ name: "value", label: "Continue current conversation", kind: "toggle", required: true }],
    presentation: { kind: "toggle", compact: { iconOnly: true }, medium: { label: "Continue conversation" } },
    defaultPlacement: { tab: "Settings", group: "Preferences", order: 0 },
    availability: readable,
    risk: "safe",
    undo: "operation-inverse",
    choreography: { target: "settings-control", region: "continueCurrentConversation" },
  }),
  appCommand({
    id: "app.devices.open",
    title: "Open Connections",
    icon: Laptop,
    description: "Open Connections: your computers and accounts on one map, their folders and health.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Connections" } },
    defaultPlacement: { tab: "Navigation", group: "Pages", order: 8 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "devices-route" },
  }),
  appCommand({
    id: "app.devices.pair",
    title: "Connect this computer",
    icon: Laptop,
    description: "Connect this computer so Bridge syncs its files.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Connect this computer" } },
    defaultPlacement: { tab: "Devices", group: "This computer", order: 0 },
    availability: readable,
    risk: "confirm",
    undo: "none(explain)",
    choreography: { target: "devices-route", region: "pair" },
  }),
  appCommand({
    id: "app.devices.add-folder",
    title: "Add a folder",
    icon: FolderPlus,
    description: "Choose a folder on this computer to use in Spectra.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Add folder" } },
    defaultPlacement: { tab: "Devices", group: "This computer", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "devices-route", region: "folders" },
  }),
  appCommand({
    id: "app.devices.add-files",
    title: "Add files",
    icon: FileUp,
    description: "Choose one or more files on this computer to keep in sync with Spectra.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Add files" } },
    defaultPlacement: { tab: "Devices", group: "This computer", order: 2 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "devices-route", region: "files" },
  }),
  appCommand({
    id: "app.devices.pause",
    title: "Pause or resume syncing",
    icon: Pause,
    description: "Pause syncing on this computer, or resume it.",
    params: z.object({ paused: z.boolean().optional() }),
    parameters: [{ name: "paused", label: "Paused", kind: "toggle" }],
    presentation: { kind: "toggle", compact: { iconOnly: true }, medium: { label: "Pause syncing" } },
    defaultPlacement: { tab: "Devices", group: "This computer", order: 3 },
    availability: readable,
    risk: "safe",
    undo: "operation-inverse",
    choreography: { target: "devices-route", region: "syncing" },
  }),
  appCommand({
    id: "app.work.open",
    title: "Open artifact",
    icon: MapIcon,
    description: "Open an artifact through the shared product navigation path.",
    params: z.object({
      workId: z.string().trim().min(1),
      surface: z.enum(["full", "panel", "tile"]).optional(),
      region: z
        .object({
          id: z.string().trim().min(1).max(400),
          label: z.string().max(240).optional(),
          excerpt: z.string().max(600).optional(),
        })
        .optional(),
    }),
    parameters: [{ name: "workId", label: "Artifact", kind: "item", required: true, placeholder: "Artifact ID" }],
    presentation: {
      kind: "button",
      compact: { iconOnly: true },
      medium: { label: "Open" },
    },
    defaultPlacement: { tab: "General", group: "Navigation", order: 0 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "library-work" },
  }),
  appCommand({
    id: "app.work.reveal-anchor",
    title: "Reveal artifact anchor",
    icon: MapIcon,
    description: "Reveal a semantic work location through the mounted editor surface.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Reveal" } },
    defaultPlacement: { tab: "General", group: "Navigation", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "artifact-anchor" },
  }),
  appCommand({
    id: "app.run.open-conversation",
    title: "Open run conversation",
    icon: MessageSquare,
    description: "Open the conversation associated with an AI run through the mounted route surface.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Open conversation" } },
    defaultPlacement: { tab: "General", group: "Navigation", order: 2 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "conversation-route" },
  }),
  appCommand({
    id: "app.library.delete",
    title: "Delete Library items",
    icon: Trash2,
    description: "Move selected Library items through the recoverable tree deletion path.",
    parameters: [{ name: "targetIds", label: "Library item IDs", kind: "item", required: true, placeholder: "Comma-separated node IDs" }],
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Delete" } },
    defaultPlacement: { tab: "Library", group: "Organization", order: 1 },
    risk: "always-confirm",
    undo: "operation-inverse",
    choreography: { target: "library-tree" },
  }),
  appCommand({
    id: "app.library.organize",
    title: "Organize Library",
    icon: FolderTree,
    description:
      "Create, rename, move, or link Library nodes through the canonical organization path.",
    parameters: [
      {
        name: "action",
        label: "Action",
        kind: "select",
        required: true,
        options: [
          { value: "create_folder", label: "Create folder" },
          { value: "rename", label: "Rename" },
          { value: "move", label: "Move" },
          { value: "link", label: "Link" },
        ],
      },
      { name: "targetIds", label: "Library item IDs", kind: "item", placeholder: "Comma-separated node IDs" },
      { name: "destinationId", label: "Destination ID", kind: "item" },
      { name: "name", label: "Name", kind: "text" },
    ],
    presentation: {
      kind: "menu",
      compact: { iconOnly: true },
      medium: { label: "Organize" },
    },
    defaultPlacement: { tab: "Library", group: "Organization", order: 0 },
    risk: "confirm",
    undo: "operation-inverse",
    choreography: { target: "library-tree" },
  }),
  appCommand({
    id: "app.sync.policy.change",
    title: "Change sync policy",
    icon: DatabaseZap,
    description: "Change storage and sync behavior through the shared N6 policy path.",
    parameters: [
      { name: "targetIds", label: "Library item IDs", kind: "item", required: true, placeholder: "Comma-separated node IDs" },
      { name: "patch", label: "Policy JSON", kind: "textarea", required: true, placeholder: '{"syncMode":"spectra"}' },
    ],
    presentation: { kind: "menu", compact: { iconOnly: true }, medium: { label: "Sync policy" } },
    defaultPlacement: { tab: "Settings", group: "Files & devices", order: 1 },
    risk: "always-confirm",
    undo: "operation-inverse",
    choreography: { target: "settings-control", region: "sync-policy" },
  }),
  appCommand({
    id: "app.memory.write",
    title: "Update memory",
    icon: Brain,
    description: "Create or revise permission-bound memory with attribution and history.",
    parameters: [{ name: "content", label: "Memory", kind: "textarea", required: true, placeholder: "What should Spectra remember?" }],
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Remember" } },
    defaultPlacement: { tab: "Context", group: "Memory", order: 0 },
    risk: "safe",
    undo: "operation-inverse",
    choreography: { target: "settings-control", region: "memory" },
  }),
  appCommand({
    id: "app.sharing.change",
    title: "Change sharing",
    icon: Share2,
    description: "Change access to an artifact, space, folder or work through the shared permissions path.",
    parameters: [
      { name: "resourceType", label: "Resource type", kind: "select", required: true, options: [{ value: "workspace", label: "Space" }, { value: "artifact", label: "Artifact" }, { value: "agent", label: "Agent" }, { value: "folder", label: "Folder" }, { value: "work", label: "Work" }] },
      { name: "resourceId", label: "Resource ID", kind: "item", required: true },
      { name: "action", label: "Action", kind: "select", required: true, options: [{ value: "invite", label: "Invite" }, { value: "change_level", label: "Change level" }, { value: "revoke", label: "Revoke" }] },
    ],
    presentation: { kind: "menu", compact: { iconOnly: true }, medium: { label: "Share" } },
    defaultPlacement: { tab: "General", group: "Collaboration", order: 0 },
    risk: "always-confirm",
    undo: "operation-inverse",
    choreography: { target: "sharing-control" },
  }),
  appCommand({
    id: "app.managebac.sync",
    title: "Sync ManageBac",
    icon: RefreshCw,
    description: "Refresh normalized ManageBac data with visible freshness and status.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Sync" } },
    defaultPlacement: { tab: "Settings", group: "Integrations", order: 0 },
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "settings-control", region: "managebac" },
  }),
  appCommand({
    id: "app.managebac.select-classes",
    title: "Choose ManageBac classes",
    icon: SlidersHorizontal,
    description: "Choose the ManageBac classes whose verified details may enter your Spectra planning scope.",
    parameters: [{ name: "recordIds", label: "Class record IDs", kind: "item", required: true, placeholder: "Comma-separated record IDs" }],
    presentation: { kind: "menu", compact: { iconOnly: true }, medium: { label: "Choose classes" } },
    defaultPlacement: { tab: "Settings", group: "Integrations", order: 1 },
    risk: "confirm",
    undo: "operation-inverse",
    choreography: { target: "settings-control", region: "managebac" },
  }),
  appCommand({
    id: "app.managebac.import-resource",
    title: "Import school resource",
    icon: FileDown,
    description: "Fetch one permissioned resource from the selected ManageBac class shelf into Library.",
    parameters: [
      { name: "sourceRecordId", label: "Resource record ID", kind: "item", required: true },
      { name: "refresh", label: "Import updated revision", kind: "toggle", required: false },
    ],
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Import to Library" } },
    defaultPlacement: { tab: "School", group: "Resources", order: 0 },
    risk: "confirm",
    undo: "none(explain)",
    choreography: { target: "school-resource-row" },
  }),
  appCommand({
    id: "app.managebac.mapping",
    title: "Change ManageBac mapping",
    icon: SlidersHorizontal,
    description: "Change how normalized ManageBac records map into Spectra.",
    presentation: { kind: "menu", compact: { iconOnly: true }, medium: { label: "Mapping" } },
    defaultPlacement: { tab: "Settings", group: "Integrations", order: 2 },
    risk: "always-confirm",
    undo: "operation-inverse",
    availability: () => ({ state: "disabled", reason: "ManageBac mapping changes use the dedicated human admin flow." }),
    choreography: { target: "settings-control", region: "managebac" },
  }),
  appCommand({
    id: "app.reference.insert",
    title: "Embed artifact",
    icon: Link2,
    description: "Show another artifact here, live, without copying it.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Embed" } },
    defaultPlacement: { tab: "References", group: "Links", order: 0 },
    risk: "safe",
    undo: "operation-inverse",
    choreography: { target: "workbar-command", region: "reference.insert" },
  }),
  appCommand({
    id: "app.reference.begin-picking",
    title: "Pick what to embed",
    icon: Link2,
    description: "Find the artifact to show in the open one, and what of it.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Pick to embed" } },
    defaultPlacement: { tab: "References", group: "Links", order: 1 },
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "workbar-command", region: "reference.add" },
  }),
  appCommand({
    id: "app.settings.change",
    title: "Change settings",
    icon: Settings2,
    description:
      "Change account-synced settings through the same preference path as the human UI.",
    presentation: {
      kind: "menu",
      compact: { iconOnly: true },
      medium: { label: "Settings" },
    },
    defaultPlacement: { tab: "Settings", group: "Preferences", order: 0 },
    risk: "always-confirm",
    undo: "operation-inverse",
    choreography: { target: "settings-control" },
  }),
  appCommand({
    id: "app.settings.manage-account",
    title: "Manage account",
    icon: Settings2,
    description: "Open your sign-in details: name, email, password and sign-in methods.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Manage account" } },
    defaultPlacement: { tab: "Settings", group: "Account", order: 1 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "settings-control", region: "account" },
  }),
  appCommand({
    id: "app.settings.clear-compute-cache",
    title: "Clear local compute cache",
    icon: DatabaseZap,
    description: "Clear disposable local compute caches without changing Spectra artifact or native files.",
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Clear cache" } },
    defaultPlacement: { tab: "Settings", group: "Device", order: 2 },
    risk: "confirm",
    undo: "none(explain)",
    choreography: { target: "settings-control", region: "compute-cache" },
  }),
  appCommand({
    id: "app.calendar.open",
    title: "Open Calendar",
    icon: CalendarDays,
    description: "Open Calendar without changing the user's artifact.",
    presentation: {
      kind: "button",
      compact: { iconOnly: true },
      medium: { label: "Calendar" },
    },
    defaultPlacement: { tab: "Navigation", group: "Routes", order: 0 },
    availability: readable,
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "calendar-route" },
  }),
  appCommand({
    id: "app.security.credentials",
    title: "Change credentials",
    icon: ShieldAlert,
    description: "Credential changes are never available to AI.",
    availability: () => ({
      state: "disabled",
      reason: "Credential changes are never AI-performable.",
    }),
    presentation: {
      kind: "button",
      compact: { iconOnly: true },
      medium: { label: "Credentials" },
    },
    defaultPlacement: { tab: "Settings", group: "Security", order: 1 },
    risk: "destructive",
    undo: "none(explain)",
    visibility: "internal",
    choreography: { target: "settings-security" },
  }),
  appCommand({
    id: "app.security.authority-mode",
    title: "Permissions",
    icon: SlidersHorizontal,
    description: "How freely an AI works for you.",
    params: z.object({ profile: z.enum(PROFILES) }),
    parameters: [{ name: "profile", label: "How freely", kind: "select", required: true, options: PROFILES.map((value) => ({ value, label: PROFILE_WORDS[value].label })) }],
    availability: readable,
    presentation: { kind: "menu", compact: { iconOnly: true }, medium: { label: "Permissions" } },
    defaultPlacement: { tab: "Settings", group: "Security", order: 2 },
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "settings-security" },
  }),
  appCommand({
    id: "app.security.delete-account",
    title: "Delete account",
    icon: UserRoundX,
    description: "Account deletion is never available to AI.",
    availability: () => ({ state: "disabled", reason: "Account deletion is never AI-performable." }),
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Delete account" } },
    defaultPlacement: { tab: "Settings", group: "Security", order: 3 },
    risk: "destructive",
    undo: "none(explain)",
    visibility: "internal",
    choreography: { target: "settings-security" },
  }),
  appCommand({
    id: "app.connections.connect",
    title: "Add a connection",
    icon: RefreshCw,
    description: "Open the Connect sheet: Google, Microsoft, Notion or this computer.",
    availability: readable,
    presentation: { kind: "button", compact: { iconOnly: true }, medium: { label: "Add a connection" } },
    defaultPlacement: { tab: "Navigation", group: "Pages", order: 9 },
    risk: "safe",
    undo: "none(explain)",
    choreography: { target: "devices-route", region: "connect" },
  }),
];

export const APP_COMMANDS: readonly Command<unknown>[] =
  APP_COMMAND_PRESENTATION.map((command) => {
    const definition = applicationCapability(command.id);
    return {
      ...command,
      capabilityId: definition.id,
      description: definition.ai.description,
      availability: definition.availability,
      risk: definition.ai.riskClass,
      choreography: definition.choreography ?? command.choreography,
      aiAuthority: definition.ai.exposed ? ("allowed" as const) : ("prohibited" as const),
      ...(!definition.ai.exposed
        ? { prohibitionReason: definition.ai.description }
        : {}),
    };
  });

export function appCommandById(id: string) {
  return APP_COMMANDS.find((command) => command.id === id);
}

export type CapabilityAuditEntry = {
  domain: string;
  action: string;
  commandId: string;
  status: "registered" | "prohibited" | "deferred";
  reason?: string;
};
