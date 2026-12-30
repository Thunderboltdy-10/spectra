import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadHistory } from "./environment";

const { query, mutate } = vi.hoisted(() => ({ query: vi.fn(), mutate: vi.fn(async () => null) }));
vi.mock("./io", () => ({ query, mutate, act: vi.fn(), readQuery: vi.fn() }));

import { forgetDeletedThreads } from "./agent-forgets";
import { codeProjectsPort } from "./code-projects";
import { saidSince } from "./environment";

const said = (role: "user" | "assistant", content: string, runId: string, by?: string) => ({ role, content, createdAt: 1, runId, ...(by ? { by } : {}) }) as ThreadHistory["unfolded"][number];
const history = (...unfolded: ThreadHistory["unfolded"]): ThreadHistory => ({ messages: [], unfolded });

describe("what a kept conversation has missed", () => {
  const heard = { throughMessageId: "r1", provider: "claude" };
  it("is nothing when it answered last, and the words since when it didn't hear them", () => {
    const base = [said("user", "a", "r1"), said("assistant", "b", "r1", "claude")];
    expect(saidSince(history(...base), heard)).toEqual([]);
    expect(saidSince(history(...base, said("user", "c", "r2")), heard)).toEqual([{ role: "user", content: "c" }]);
  });
  it("is what another AI answered meanwhile, by its name", () => {
    expect(saidSince(history(said("user", "a", "r1"), said("assistant", "b", "r1", "claude"), said("user", "c", "r2"), said("assistant", "d", "r2", "codex")), heard)).toEqual([{ role: "user", content: "c" }, { role: "assistant", content: "d", by: "codex" }]);
  });
  it("isn't known when its last message isn't here", () => {
    expect(saidSince(history(said("user", "c", "r2")), heard)).toBeNull();
  });
});

describe("conversations of deleted threads", () => {
  beforeEach(() => vi.clearAllMocks());
  const rows = [
    { id: "1", threadId: "a", computerId: "pc" },
    { id: "2", threadId: "b", computerId: "laptop" },
    { id: "3", threadId: "c", computerId: "pc" },
  ];
  it("go from the computer that is there, and wait for the others", async () => {
    query.mockResolvedValue(rows);
    const forget = vi.fn(async () => "pc");
    expect(await forgetDeletedThreads("me", "account", forget)).toBe(2);
    expect(mutate).toHaveBeenCalledWith("agentSessions:forgotten", { actorClerkId: "me", ids: ["1", "3"] });
  });
  it("all wait when no computer answers", async () => {
    query.mockResolvedValue(rows);
    const forget = vi.fn(async () => Promise.reject(new Error("off")));
    expect(await forgetDeletedThreads("me", "account", forget as never)).toBe(0);
    expect(forget).toHaveBeenCalledTimes(1);
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("a project's item in the Library", () => {
  beforeEach(() => vi.clearAllMocks());
  const opened = { projectId: "p1", name: "Snake", computer: { id: "pc", name: "Studio PC" }, toolCallId: "c" };
  const place = { projectId: "p1", computer: "Studio PC", computerId: "pc" };
  const create = vi.fn(async (item: { title: string }) => ({ id: "new", title: item.title }));

  it("is made for a new project, once", async () => {
    query.mockResolvedValue([]);
    expect(await codeProjectsPort({ actorClerkId: "me" }, create).keep(opened, new AbortController().signal)).toEqual({ artifactId: "new", title: "Snake" });
    expect(mutate).toHaveBeenCalledWith("codeProjects:set", { actorClerkId: "me", artifactId: "new", place });
    vi.clearAllMocks();
    query.mockResolvedValue([{ artifactId: "x", title: "My snake", place }]);
    expect(await codeProjectsPort({ actorClerkId: "me" }, create).keep(opened, new AbortController().signal)).toEqual({ artifactId: "x", title: "My snake" });
    expect(create).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });
  it("is the project the chat is about, when that has no folder yet", async () => {
    query.mockResolvedValue([{ artifactId: "own", title: "Snake game" }]);
    const port = codeProjectsPort({ actorClerkId: "me", own: { artifactId: "own", title: "Snake game", placed: false } }, create);
    expect(await port.keep(opened, new AbortController().signal)).toEqual({ artifactId: "own", title: "Snake game" });
    expect(create).not.toHaveBeenCalled();
    expect(mutate).toHaveBeenCalledWith("codeProjects:set", { actorClerkId: "me", artifactId: "own", place });
  });
  it("is found by its name in any case, its id or its folder's", async () => {
    query.mockResolvedValue([{ artifactId: "x", title: "My Snake", place }]);
    const port = codeProjectsPort({ actorClerkId: "me" }, create);
    for (const ref of ["my snake", "x", "p1"]) expect(await port.find(ref)).toMatchObject({ artifactId: "x", projectId: "p1" });
    expect(await port.find("tetris")).toBeNull();
  });
});
