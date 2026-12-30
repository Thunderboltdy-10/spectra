import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vTokenKinds } from "./aiCostSchema";

/* What the Code page keeps in the person's account (docs/workspace/12-code.md). */

/** `projectId` is what that computer calls the folder; the folder itself is never named here. */
export const vCodePlace = v.object({ projectId: v.string(), computer: v.string(), computerId: v.optional(v.string()) });
/** Its repository on GitHub, "owner/name". */
export const vCodeRepository = v.object({ name: v.string(), private: v.boolean(), branch: v.string() });

/**
 * What makes a unit of work a code project (codeProjects.ts). Its item in the
 * Library says what it is called; its files are in a folder on one computer,
 * or in the item itself for a small one that runs in the browser.
 */
export const vCodeProject = v.object({
  artifactId: v.id("spectraArtifacts"),
  place: v.optional(vCodePlace),
  repository: v.optional(vCodeRepository),
  /** How it starts, when someone said so; otherwise the computer finds out. */
  start: v.optional(v.string()),
  /** Its own answer to "Add Spectra to commits and pull requests". */
  coauthor: v.optional(v.boolean()),
  /** How freely Codex or Claude works here (shared/agent-session.ts). Asks before changes when unset. */
  mode: v.optional(v.union(v.literal("ask"), v.literal("edits"), v.literal("plan"))),
  /** Its chat works in this separate copy until that is brought into the project. */
  copyId: v.optional(v.string()),
});

/** Sealed by the server (lib/connectors/crypto.ts): Convex never sees what is in it. */
export const vSealed = v.object({ ciphertext: v.string(), nonce: v.string(), authTag: v.string(), keyVersion: v.number() });

export const codeTables = {
  /** A person's GitHub (github.ts). One each. Its key lasts eight hours and is renewed on the server, one renewal at a time. */
  githubAccounts: defineTable({
    accountId: v.id("accounts"),
    login: v.string(),
    name: v.optional(v.string()),
    /** Who a commit is by: their address there, or the one GitHub makes for people who hide theirs. */
    email: v.string(),
    userId: v.number(),
    token: vSealed,
    state: v.union(v.literal("active"), v.literal("ended")),
    connectedAt: v.number(),
    refreshingUntil: v.optional(v.number()),
  }).index("by_account", ["accountId"]),
  /** A sign-in at GitHub on its way: the code the person types there is shown once and never kept. */
  githubSignIns: defineTable({
    accountId: v.id("accounts"),
    device: vSealed,
    /** Seconds GitHub wants between two questions. */
    every: v.number(),
    nextAt: v.number(),
    expiresAt: v.number(),
  }).index("by_account", ["accountId"]),
  /** What a person chose for all their projects. No row: as it comes. */
  codeSettings: defineTable({
    accountId: v.id("accounts"),
    /** Spectra beside the person in commits, and at the end of pull requests. On when unset. */
    coauthor: v.optional(v.boolean()),
  }).index("by_account", ["accountId"]),
  /** A person's AI use of one day (UTC) by hour and model, for the usage on the Code page (aiUsage.ts). Kept 100 days. */
  aiUsageDays: defineTable({
    accountId: v.id("accounts"),
    day: v.string(),
    hours: v.array(v.object({
      hour: v.number(),
      source: v.union(v.literal("spectra"), v.literal("own_subscription")),
      model: v.string(),
      ...vTokenKinds.fields,
      cacheWrite: v.optional(v.number()),
      calls: v.number(),
      /** What it was used in (shared/code-usage.ts). Unset for hours from before this was counted. */
      part: v.optional(v.union(v.literal("thread"), v.literal("work"), v.literal("code"), v.literal("helper"), v.literal("background"))),
      /** The code project it was for: its item in the Library. */
      project: v.optional(v.id("spectraArtifacts")),
    })),
  })
    .index("by_account_day", ["accountId", "day"])
    .index("by_day", ["day"]),
};
