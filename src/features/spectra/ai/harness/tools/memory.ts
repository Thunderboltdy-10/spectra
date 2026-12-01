import { MEMORY_LOADS, type MemoryChange, type MemoryLoad } from "../../../../../../shared/memory-files";
import { ToolInputError, type HarnessTool } from "../types";
import { optionalString, requireString, type HarnessSession } from "./shared";
import type { BringConversation } from "../backend";

/** A passport brings a handful of conversations, never the whole history. */
export const MAX_BROUGHT = 12;
const APPS = ["ChatGPT", "Claude", "Gemini", "Other"] as const;

/*
 * The agent's own notes about the user. The always-loaded files are already in
 * the environment; these open a topic and change a file. Not the library: work
 * lives in artifacts, skills are guides, and these are what Spectra knows.
 */

export function readMemoryTool(session: HarnessSession): HarnessTool<{ topic: string }> {
  return {
    name: "read_memory",
    description:
      "Open one of your longer notes about the user, by the topic slug listed in the environment. Do it when that topic bears on what they asked; the summary line tells you if it does.",
    parameters: {
      type: "object",
      properties: { topic: { type: "string" } },
      required: ["topic"],
      additionalProperties: false,
    },
    effect: "read",
    label: () => "Checking my notes",
    parse: (raw) => ({ topic: requireString(raw, "topic", 100) }),
    execute: async (args, ctx) => {
      const topic = await session.backend.readMemoryTopic(args.topic, ctx.signal);
      if (!topic) return { ok: false, content: `There is no topic called ${args.topic}. The environment lists the ones that exist.` };
      return { ok: true, content: `# ${topic.title}\n${topic.summary}\n\n${topic.content}` };
    },
  };
}

const TEXT_FIELDS = ["slug", "title", "summary", "add", "find", "replace", "rewrite"] as const;

export function updateMemoryTool(session: HarnessSession): HarnessTool<MemoryChange> {
  return {
    name: "update_memory",
    description:
      "Change your notes about the user. file about: who they are and what they are doing. file preferences: how they want you to work, each line saying where it applies. file topic: a note on one matter that will come up again, by slug; a new slug needs title and summary. Prefer adding to a topic that exists over starting another, and keep topics few. Say what changes with add (a new line), find with replace (exact text; an empty replace removes it), or rewrite (the whole file, when it is near its limit). remove erases a topic. load says when a topic is read: ask (the default: only its summary is in view, read_memory opens it), place (read whenever a conversation is in one of placeIds, the workspaces it belongs to), always (read before every message: only for the very few that shape nearly every answer). A topic may change its load without changing its text. The result says if it saved.",
    parameters: {
      type: "object",
      properties: {
        file: { type: "string", enum: ["about", "preferences", "topic"] },
        slug: { type: "string" },
        title: { type: "string" },
        summary: { type: "string", description: "One line that says when this topic is worth opening." },
        add: { type: "string" },
        find: { type: "string" },
        replace: { type: "string" },
        rewrite: { type: "string" },
        remove: { type: "boolean" },
        load: { type: "string", enum: ["ask", "place", "always"] },
        placeIds: { type: "array", items: { type: "string" }, description: "Workspace placeIds from the environment, for load place." },
        source: { type: "string", enum: ["passport"], description: "Only when the note comes from a passport another AI wrote." },
        origin: { type: "string", description: "With source passport: the app it came from, such as ChatGPT, Claude or Gemini." },
      },
      required: ["file"],
      additionalProperties: false,
    },
    // It writes, and like every write it never asks: notes are the person's to correct in Settings.
    effect: "write",
    label: () => "Updating my notes",
    parse: (raw) => {
      if (raw.file !== "about" && raw.file !== "preferences" && raw.file !== "topic")
        throw new ToolInputError("file must be about, preferences or topic.");
      const change: MemoryChange = { file: raw.file };
      for (const field of TEXT_FIELDS) {
        const value = field === "replace" && raw.replace === "" ? "" : optionalString(raw, field, 8_000);
        if (value !== undefined) change[field] = value;
      }
      if (raw.remove === true) change.remove = true;
      if (raw.load !== undefined) {
        if (!MEMORY_LOADS.includes(raw.load as MemoryLoad)) throw new ToolInputError("load must be ask, place or always.");
        change.load = raw.load as MemoryLoad;
      }
      if (raw.placeIds !== undefined) {
        if (!Array.isArray(raw.placeIds) || raw.placeIds.some((id) => typeof id !== "string")) throw new ToolInputError("placeIds must be a list of placeIds.");
        change.placeIds = (raw.placeIds as string[]).slice(0, 12);
      }
      if (raw.source === "passport") change.source = "passport";
      const origin = optionalString(raw, "origin", 40);
      if (origin) change.origin = origin;
      if (change.file !== "topic" && (change.load || change.placeIds || change.source))
        throw new ToolInputError("load, placeIds and source belong to topics; about and preferences are always read.");
      if (change.file === "topic" && !change.slug && !change.title) throw new ToolInputError("A topic needs a slug.");
      return change;
    },
    execute: async (args, ctx) => {
      // A passport's notes go to a draft the person reads and saves at once (08, "Passport, finished").
      const change = session.passport ? { ...args, draft: { app: session.passport.app } } : args;
      const result = await session.backend.updateMemory(change, ctx.signal);
      if (result.ok) session.memoryWritten = true;
      return { ok: result.ok, content: result.message };
    },
  };
}

type BringArgs = { title: string; summary: string; weight: "full" | "light"; placeId?: string };

/** Only in a passport run: one conversation from the other AI becomes a thread here. */
export function bringConversationTool(session: HarnessSession): HarnessTool<BringArgs> {
  return {
    name: "bring_conversation",
    description:
      "Bring one conversation from the passport across as a thread of its own, so the person carries on there. title: its title as it was. summary: where it got to, written to them in Markdown (what it was for, what was decided or written, what is left), from the passport's own words, never invented. weight: full when they chose it (a conversation ticked in an export, or a project handover), light when the other AI picked it. placeId: the workspace it belongs to, when it plainly belongs to one. Bring only work still in progress; the result says if it was made.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        weight: { type: "string", enum: ["full", "light"] },
        placeId: { type: "string" },
      },
      required: ["title", "summary", "weight"],
      additionalProperties: false,
    },
    effect: "write",
    label: (args) => `Bringing *${args.title}* across`,
    parse: (raw) => {
      const weight = raw.weight === "light" ? "light" : raw.weight === "full" ? "full" : null;
      if (!weight) throw new ToolInputError("weight is full or light.");
      const placeId = optionalString(raw, "placeId", 100);
      if (placeId && session.places && !session.places.some((place) => place.id === placeId))
        throw new ToolInputError("placeId must be one of the workspaces in the environment.");
      return { title: requireString(raw, "title", 200), summary: requireString(raw, "summary", 6000), weight, ...(placeId ? { placeId } : {}) };
    },
    execute: async (args, ctx) => {
      const passport = session.passport;
      if (!passport || !session.backend.bringConversation)
        return { ok: false, content: "Conversations are brought across only while reading a passport." };
      if (passport.brought >= MAX_BROUGHT)
        return { ok: false, content: `A passport brings at most ${MAX_BROUGHT} conversations. Keep the rest as notes instead.` };
      const app = (APPS as readonly string[]).includes(passport.app) ? (passport.app as BringConversation["app"]) : "Other";
      const made = await session.backend.bringConversation(
        { title: args.title, summary: args.summary, app, weight: args.weight, ...(args.placeId ? { workspaceId: args.placeId } : {}) },
        ctx.signal,
      );
      if (!made.existing) passport.brought += 1;
      return {
        ok: true,
        content: made.existing
          ? `"${made.title}" was already brought across (thread ${made.threadId}).`
          : `Brought across as the thread "${made.title}" (thread ${made.threadId}).`,
      };
    },
  };
}
