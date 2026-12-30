// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleSpectraAiUiEvent,
  rememberCommittedArtifactResult,
} from "../collaboration/ai-ui-events";
import {
  __resetFollowAi,
  followAiActor,
  getAiLocation,
  getAiSurfaceLocation,
  isFollowingAi,
  noteAiSurface,
  setFollowingAi,
} from "../collaboration/follow-ai";
import { spectraBus } from "../events";
import { AppChoreographyMount } from "../collaboration/app-choreography-host";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("../settings/preference-store", async (original) => ({ ...(await original<typeof import("../settings/preference-store")>()), useSpectraPreferences: () => ({ preferences: { ai: {} } }) }));
const reveal = vi.hoisted(() => ({ post: vi.fn(), success: vi.fn() }));
vi.mock("../data/api", async (original) => ({ ...(await original<typeof import("../data/api")>()), postSpectra: reveal.post }));
vi.mock("@/components/ui/toast", async (original) => {
  const actual = await original<typeof import("@/components/ui/toast")>();
  return { ...actual, toast: Object.assign(actual.toast, { success: reveal.success }) };
});

describe("AI UI events", () => {
  beforeEach(() => __resetFollowAi());

  it("remembers semantic navigation without moving a non-followed viewport", () => {
    const navigated: string[] = [];
    spectraBus.handle("navigation.show", ({ route }) => {
      navigated.push(route);
    });

    handleSpectraAiUiEvent({
      key: "navigate",
      payload: { destination: "settings", targetId: "toolbar" },
    });

    expect(navigated).toEqual([]);
    expect(getAiSurfaceLocation()).toMatchObject({
      route: "settings",
      target: "toolbar",
    });

    setFollowingAi(true);
    expect(navigated).toEqual(["settings"]);
  });

  it("opens an artifact only for someone watching", () => {
    const opened: string[] = [];
    spectraBus.handle("work.open", ({ workId }) => {
      opened.push(workId);
    });

    handleSpectraAiUiEvent({
      key: "navigate",
      payload: { destination: "artifact", targetId: "artifact-7" },
    });
    expect(opened).toEqual([]);
    expect(getAiLocation()?.note).toBe("Opening the requested artifact");

    setFollowingAi(true);
    expect(opened).toEqual(["artifact-7"]);
  });

  it("refreshes Calendar on each committed placement with its arrival target already available", () => {
    const targets: Array<string | undefined> = [];
    const remove = spectraBus.on("calendar.changed", () => {
      targets.push(getAiSurfaceLocation()?.target);
    });
    try {
      for (const targetId of ["monday-block", "tuesday-block", "wednesday-block"]) {
        handleSpectraAiUiEvent({
          key: "calendar_changed",
          runId: "planning-run",
          payload: { targetId },
        });
      }
      expect(targets).toEqual(["monday-block", "tuesday-block", "wednesday-block"]);
    } finally {
      remove();
    }
  });

  it("opens a followed view at the place Spectra named, and drops a malformed one", () => {
    const regions: unknown[] = [];
    const remove = spectraBus.handle("work.open", ({ region }) => {
      regions.push(region);
    });
    setFollowingAi(true);
    handleSpectraAiUiEvent({
      key: "navigate",
      payload: { destination: "artifact", targetId: "artifact-8", region: "slide-3" },
    });
    handleSpectraAiUiEvent({
      key: "navigate",
      payload: { destination: "artifact", targetId: "artifact-9", region: { label: 4 } },
    });
    expect(regions).toEqual([{ id: "slide-3" }, undefined]);
    remove();
  });

  it("waits for a committed artifact id before a watched view opens a new artifact", () => {
    const opened: string[] = [];
    const remove = spectraBus.handle("work.open", ({ workId }) => {
      opened.push(workId);
    });
    followAiActor("run-created");

    rememberCommittedArtifactResult({
      runId: "run-created",
      affected: [{ type: "pending_artifact", id: "pending-1" }],
    });
    expect(opened).toEqual([]);

    rememberCommittedArtifactResult({
      runId: "run-created",
      affected: [{ type: "artifact", id: "saved-artifact-1" }],
    });
    expect(opened).toEqual(["saved-artifact-1"]);
    remove();
  });

  it("projects Library and settings mutations into semantic surfaces", () => {
    handleSpectraAiUiEvent({
      key: "organize_library",
      payload: { targetId: "folder-1", note: "Created Sources" },
    });
    expect(getAiSurfaceLocation()).toMatchObject({
      route: "library",
      target: "folder-1",
      note: "Created Sources",
    });
    handleSpectraAiUiEvent({
      key: "settings_changed",
      payload: { note: "Updated toolbar" },
    });
    expect(getAiSurfaceLocation()).toMatchObject({
      route: "settings",
      target: "preferences",
      note: "Updated toolbar",
    });
  });

  it("keeps Follow on the prepared settings section after its saved event", () => {
    const targets: Array<string | undefined> = [];
    const remove = spectraBus.handle("navigation.show", ({ target }) => { targets.push(target); });
    followAiActor("settings-run");
    noteAiSurface({ actorId: "settings-run", route: "settings", target: "writing", note: "Updating Smart completion" });
    handleSpectraAiUiEvent({
      key: "settings_changed", runId: "settings-run",
      payload: { targetId: "writing", note: "Updated Spectra settings" },
    });
    expect(getAiSurfaceLocation()).toMatchObject({ target: "writing" });
    expect(targets).toEqual(["writing"]);
    remove();
  });

  it("remembers a saved outcome without replaying a fictitious control action", async () => {
    const { getAppChoreographyCoordinator, __resetAppChoreographyHost } =
      await import("../collaboration/app-choreography-host");
    __resetAppChoreographyHost();
    setFollowingAi(true);
    handleSpectraAiUiEvent({
      key: "organize_library",
      runId: "run-wired",
      payload: { targetId: "folder-1", note: "Created Sources" },
    });
    expect(getAppChoreographyCoordinator().snapshot()).toEqual([]);
    expect(getAiSurfaceLocation()).toMatchObject({ target: "folder-1", note: "Created Sources" });
    __resetAppChoreographyHost();
  });

  it("does not choreograph an event it has no place for", async () => {
    const { getAppChoreographyCoordinator, __resetAppChoreographyHost } =
      await import("../collaboration/app-choreography-host");
    __resetAppChoreographyHost();
    setFollowingAi(true);
    handleSpectraAiUiEvent({
      key: "unknown_notice",
      runId: "run-unknown",
      payload: { note: "Approval is required." },
    });
    expect(getAppChoreographyCoordinator().snapshot()).toEqual([]);
    __resetAppChoreographyHost();
  });

  it("does not turn an unacknowledged reference event into a save claim", async () => {
    const receipts: Array<Record<string, unknown>> = [];
    const remove = spectraBus.on("ai.ui.referenceReceipt", (payload) => {
      receipts.push(payload as Record<string, unknown>);
    });
    handleSpectraAiUiEvent({
      key: "reference_insert",
      runId: "run-ref",
      payload: {
        hostWorkId: "host-1",
        targetWorkId: "target-1",
        targetWorkType: "document",
        note: "Insert a live reference",
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(receipts.some((row) => row.phase === "queued_refresh")).toBe(true);
    expect(receipts.every((row) => row.ok === false)).toBe(true);
    remove();
  });

  it("displays a saved reference on replay without asking any editor to insert it", () => {
    const receipts: Array<Record<string, unknown>> = [];
    let inserted = 0;
    const stopInsert = spectraBus.handle("reference.insert", () => { inserted += 1; });
    const stopReceipt = spectraBus.on("ai.ui.referenceReceipt", (payload) => { receipts.push(payload); });
    const event = { key: "reference_insert", payload: { hostWorkId: "host", targetWorkId: "target",
      receipt: { phase: "canonical_write", operationId: "operation", embedId: "embed", versionId: "version" } } };
    handleSpectraAiUiEvent(event);
    handleSpectraAiUiEvent(event);
    expect(inserted).toBe(0);
    expect(receipts).toHaveLength(2);
    expect(receipts.every((row) => row.ok === true && row.phase === "canonical_write")).toBe(true);
    stopInsert();
    stopReceipt();
  });

  it("takes the page of someone watching to the work, and gives it back the moment they do something", async () => {
    const container = document.createElement("div");
    const page = document.createElement("main");
    const island = document.createElement("div");
    island.setAttribute("data-island", "");
    document.body.append(page, island, container);
    const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    const root = createRoot(container);
    try {
      await act(async () => root.render(createElement(AppChoreographyMount)));
      // Not watched: the page stays where it is.
      noteAiSurface({ actorId: "run-ui", route: "library", note: "Making a folder" });
      expect(router.push).not.toHaveBeenCalled();
      await act(async () => {
        noteAiSurface({ actorId: "run-ui", route: "settings", target: "appearance", note: "Changing the theme" });
        followAiActor("run-ui");
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(router.push).toHaveBeenCalledWith("/settings/appearance");

      // Reading the thread, or holding a key on the way to a shortcut, is still watching.
      island.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      page.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", bubbles: true }));
      expect(isFollowingAi()).toBe(true);
      // Their own press ends it, and still does what it does.
      const pressed = vi.fn();
      page.addEventListener("pointerdown", pressed);
      page.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
      expect(isFollowingAi()).toBe(false);
      expect(pressed.mock.calls[0]![0].defaultPrevented).toBe(false);
      router.push.mockClear();
      noteAiSurface({ actorId: "run-ui", route: "calendar", note: "Adding an event" });
      expect(router.push).not.toHaveBeenCalled();
      // Back to Spectra picks up where it is now.
      await act(async () => {
        followAiActor("run-ui");
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(router.push).toHaveBeenCalledWith("/calendar");
    } finally {
      await act(async () => root.unmount());
      page.remove();
      island.remove();
      container.remove();
      if (previousActEnvironment === undefined) delete actEnvironment.IS_REACT_ACT_ENVIRONMENT;
      else actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
  });

  it("shows a public link Spectra made to the user once, fetched with their session, never from the event", async () => {
    window.localStorage.clear();
    reveal.post.mockResolvedValue({ url: "/public#secret-token" });
    const event = { key: "public_link_created", runId: "run-1", payload: { targetId: "work", resourceType: "artifact", linkId: "link", operationId: "op-1" } };
    expect(JSON.stringify(event)).not.toContain("secret-token");
    handleSpectraAiUiEvent(event);
    handleSpectraAiUiEvent(event); // a replay after reload
    await vi.waitFor(() => expect(reveal.success).toHaveBeenCalledTimes(1));
    expect(reveal.post).toHaveBeenCalledTimes(1);
    expect(reveal.post).toHaveBeenCalledWith({ action: "revealAiPublicLink", runId: "run-1", operationId: "op-1" });
    const [message, options] = reveal.success.mock.calls[0]!;
    expect(message).toBe("Spectra made a public link");
    expect(options.action.label).toBe("Copy link");
  });

  it("tells an open Code editor that Spectra changed its published build", () => {
    const changed: string[] = [];
    const off = spectraBus.on("code.publishedChanged", ({ artifactId }) => changed.push(artifactId));
    handleSpectraAiUiEvent({ key: "runtime_published", runId: "run-1", payload: { targetId: "code-1", note: "Published the live build" } });
    off();
    expect(changed).toEqual(["code-1"]);
    expect(getAiLocation()).toMatchObject({ artifactId: "code-1" });
  });

  it("tells an open agent studio that Spectra changed the agent's releases", () => {
    const changed: string[] = [];
    const off = spectraBus.on("agent.releasesChanged", ({ agentId }) => changed.push(agentId));
    handleSpectraAiUiEvent({ key: "agent_released", runId: "run-1", payload: { targetId: "agent-1", note: "Published release 3" } });
    handleSpectraAiUiEvent({ key: "agent_checked", runId: "run-1", payload: { targetId: "agent-1", note: "The agent passed its checks" } });
    off();
    expect(changed).toEqual(["agent-1", "agent-1"]);
    expect(getAiLocation()).toMatchObject({ artifactId: "agent-1" });
  });

  it("tells an open agent studio that Spectra used or changed the agent's bench", () => {
    const changed: string[] = [];
    const off = spectraBus.on("agent.benchChanged", ({ agentId }) => changed.push(agentId));
    handleSpectraAiUiEvent({ key: "agent_bench_changed", runId: "run-1", payload: { targetId: "agent-2", note: "The draft answered on the bench" } });
    handleSpectraAiUiEvent({ key: "agent_bench_changed", runId: "run-1", payload: { note: "No agent" } });
    off();
    expect(changed).toEqual(["agent-2"]);
    expect(getAiLocation()).toMatchObject({ artifactId: "agent-2", note: "The draft answered on the bench" });
  });

  it("tells an open agent studio that Spectra compiled the agent", () => {
    const compiled: string[] = [];
    const off = spectraBus.on("agent.compiled", ({ agentId }) => compiled.push(agentId));
    handleSpectraAiUiEvent({ key: "agent_compiled", runId: "run-1", payload: { targetId: "agent-3", note: "Drafted 2 skills in the Foundry" } });
    handleSpectraAiUiEvent({ key: "agent_compiled", runId: "run-1", payload: { note: "No agent" } });
    off();
    expect(compiled).toEqual(["agent-3"]);
    expect(getAiLocation()).toMatchObject({ artifactId: "agent-3", note: "Drafted 2 skills in the Foundry" });
  });

  it("points Follow at a school resource Spectra copied into the Library, and ignores an event with no artifact", () => {
    handleSpectraAiUiEvent({ key: "managebac_resource_imported", runId: "run-1", payload: { note: "Copied a school resource into your Library" } });
    expect(getAiLocation()).toBeNull();
    handleSpectraAiUiEvent({ key: "managebac_resource_imported", runId: "run-1", payload: { targetId: "work-9", note: "Copied a school resource into your Library" } });
    expect(getAiLocation()).toMatchObject({ artifactId: "work-9", note: "Copied a school resource into your Library" });
  });

  it("refreshes the notifications when Spectra answers an invitation", () => {
    let refreshed = 0;
    const off = spectraBus.on("notifications.changed", () => { refreshed += 1; });
    handleSpectraAiUiEvent({ key: "share_invitation_answered", runId: "run-1", payload: { note: "Accepted the invitation" } });
    off();
    expect(refreshed).toBe(1);
  });
});
