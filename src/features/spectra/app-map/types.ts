import type { IconName } from "@/components/icons";

/*
 * The App Map's shape (docs/workspace/07-ai.md, "The App Map"). One manifest
 * per page; every other description of the app (the rail, Ctrl+K, the AI's
 * index and describe_app, the routes the AI may follow, choreography) is
 * generated from these. Plain data: the server, the client and the checks
 * share it, so nothing here imports React.
 */

/** Who a page is for. Members see their own pages; admins also see theirs. */
export type AppRole = "member" | "school_admin" | "superadmin";

/** What a page needs beyond a role (08, "Abilities"). */
export type AppAbility = "desktop" | "school";

/** The places on a page an action can sit. */
export type ActionPlacement = "header" | "section" | "row" | "object-menu" | "palette" | "ai";

/** How a hidden section is brought into view before the performer can reach it. */
export type SectionReveal =
  | { kind: "tab"; param: string; value: string }
  /** A sub-page with its own address (01: sub-pages are path segments). */
  | { kind: "path"; path: string }
  | { kind: "panel"; label: string };

export type AppSection = {
  /** Stable within the page; the kit emits it as `data-spectra-section`. */
  id: string;
  title: string;
  /** One sentence, for people and the AI. */
  purpose: string;
  reveal?: SectionReveal;
  /** Words people use for it, beyond its title ("bin" for Trash). Ctrl+K finds it by them. */
  words?: readonly string[];
};

export type AppAction = {
  /** A declared command id: an `app.*` command or a catalog action. */
  command: string;
  placement: ActionPlacement;
  /** The section it sits in, when it sits in one. */
  section?: string;
  /** Words people use for it, beyond its title. */
  words?: readonly string[];
};

/** A short Q and A for the help panel (08); `show` names actions "Show me" performs. */
export type AppHelp = { question: string; answer: string; show?: readonly string[] };

/** `kinds` shows folder, workspace and work side by side. `key` is a new name for an intro worth showing again after it changed. */
export type AppIntro = { picture: string; lines: readonly [string] | readonly [string, string]; show?: readonly string[]; kinds?: boolean; key?: string };

/**
 * An open hint on a key button (08, "Hints"). `inline` hints are drawn by
 * their own control (the Add sheet's Sync and Copy), not by the hint layer.
 */
export type AppHint = { command: string; text: string; inline?: boolean };

/**
 * A tip for something new on screen, wherever it is (08, "Tips"). It points at
 * the first match of `at`, and comes back each day until it is closed or used.
 */
export type AppTip = { id: `tip.${string}`; at: string; text: string };

/** `at` is the day it shipped (YYYY-MM-DD): the help panel's What's new keeps 14 days. */
export type AppChange = { release: string; note: string; at?: string };

export type PageManifest = {
  /** Stable id: `library`, `profile.analytics`. Skills and help refer to it. */
  id: string;
  /** The route's pathname. A query (`?tab=`) names a section of another page's route. */
  route: string;
  /** Other paths that land on this page (old addresses that redirect here). */
  aliases?: readonly string[];
  title: string;
  /** The short name commands use ("Open <name>"); the title by default. */
  name?: string;
  /** One sentence for people. */
  purpose: string;
  /** One sentence for the AI: what it finds here and does here. */
  aiPurpose: string;
  /** Public pages are shown before sign-in; the AI index leaves them out. */
  audience: "public" | { roles: readonly AppRole[]; abilities?: readonly AppAbility[]; flags?: readonly string[] };
  /** The parent page, for a page shown inside another (a profile tab, an open artifact). */
  parent?: string;
  /** Its name as a tab among its parent's sub-pages, when that differs from the title. */
  tab?: string;
  /** Sub-pages shown as tabs under the title, in order, by id; the page itself may be the first. */
  subPages?: readonly string[];
  /** In the rail, in this order, with this glyph. `key` keeps a saved rail order's older name. */
  /** `menu`: reached from the account menu rather than drawn in the rail itself. */
  rail?: { order: number; glyph: IconName; label?: string; key?: string; menu?: boolean };
  /**
   * The destination the AI may open and follow a person to (`open_in_spectra`,
   * `navigation.show`). `href` is the address without a target (the route by
   * default); `target` is how a target id joins it: a path segment, a query
   * parameter (on another page with `at`), or a flag set when the target names it.
   */
  follow?: {
    key: string;
    href?: string;
    target?: "path" | { query: string; at?: string } | { flag: string };
    keywords?: readonly string[];
    /** Other app commands that open it, beyond the page's own open command. */
    ui?: readonly `app.${string}`[];
    /** A sample target, for find_commands' example. */
    example?: string;
  };
  /** The command that opens this page from the palette and the AI. Defaults to `app.page.<id>`. */
  openCommand?: string;
  sections?: readonly AppSection[];
  actions?: readonly AppAction[];
  /** Object types shown here; their menus come from OBJECT_MENUS. */
  objects?: readonly string[];
  intro?: AppIntro;
  help?: readonly AppHelp[];
  hints?: readonly AppHint[];
  /** How to use the page well, and what to avoid. */
  aiNotes?: readonly string[];
  since: AppChange;
  changed?: AppChange;
};

/**
 * One item of an object's menu. `id` is how a page binds it to what it does;
 * a page leaves out (never disables) an item that doesn't apply to what is
 * under the pointer. `group` starts a new block after a separator; `danger`
 * items are drawn in the danger tone.
 */
export type ObjectMenuItem = { id: string; command: string; label: string; group?: number; danger?: boolean; shortcut?: string; /** Behind More: the first few are what is most likely wanted. */ more?: true };

/** One menu per object type (01, "Object menus"); each item a declared command. */
export type ObjectMenu = { type: string; title: string; items: readonly ObjectMenuItem[] };
