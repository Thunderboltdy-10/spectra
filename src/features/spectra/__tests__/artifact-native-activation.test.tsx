// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useArtifactNativeSync } from "../components/artifact-native-sync";
import { spectraBus } from "../events";

// Opening a OneNote page asks its computer for a fresh read; these works are Office files.
vi.mock("convex/react", () => ({ useMutation: () => vi.fn(async () => undefined) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fixture(content: unknown, application = "PowerPoint") {
  const snapshot = { title: "Audit.pptx", summary: "", tagDraft: "", content };
  const value = { title: snapshot.title, summary: "", tags: [], content };
  return {
    artifactId: "audit-presentation",
    nativeOfficeDocument: true,
    nativeWordDocument: application === "Word",
    nativeOfficeApplication: application,
    dirty: false,
    userHasEditedRef: { current: false },
    reconcilingRemoteRef: { current: false },
    currentSnapshotRef: { current: snapshot },
    live: {
      liveValue: value,
      synchronize: vi.fn(async () => undefined),
      modelSnapshot: { initialized: true, validity: "valid", value: { content } },
      unsynchronizedChanges: 0,
    },
    replicas: undefined,
    conflicts: undefined,
    setContent: vi.fn(),
    setBaseline: vi.fn(),
    setDirty: vi.fn(),
  } satisfies Parameters<typeof useArtifactNativeSync>[0];
}

it.each(["Word", "Excel", "PowerPoint"])("does not replay an old %s activation over an edit that has already saved", async (application) => {
  const original = { slides: [{ id: "slide-1", title: "Original" }] };
  const edited = { slides: [{ id: "slide-1", title: "Newer saved text" }] };
  let reply!: (value: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>(resolve => { reply = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const props = fixture(original, application);
  const hook = renderHook(() => useArtifactNativeSync(props));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  // Autosave has cleared dirty/userHasEdited by the time the older response
  // arrives. The current content, rather than those transient flags, decides.
  props.currentSnapshotRef.current = { ...props.currentSnapshotRef.current, content: edited };
  props.live.liveValue.content = edited;
  props.live.modelSnapshot.value.content = edited;
  hook.rerender();
  await act(async () => reply(new Response(JSON.stringify({ state: "opened", content: original }))));
  expect(props.live.synchronize).not.toHaveBeenCalled();
  expect(props.setContent).not.toHaveBeenCalled();
  expect(hook.result.current.nativeProjectionOverrideRef.current).toBeUndefined();
});

it("still applies a pristine first activation projection", async () => {
  const original = { slides: [] };
  const native = { slides: [{ id: "slide-1", title: "Native text" }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ state: "opened", content: native }))));
  const props = fixture(original);
  renderHook(() => useArtifactNativeSync(props));
  await waitFor(() => expect(props.setContent).toHaveBeenCalledWith(native));
  expect(props.live.synchronize).toHaveBeenCalledWith(expect.objectContaining({ content: native }));
});

it("applies its own first-activation response exactly once", async () => {
  const native = { slides: [{ id: "slide-1", title: "Native text" }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ state: "opened", content: native }))));
  const props = fixture({ slides: [] });
  renderHook(() => useArtifactNativeSync(props));
  await waitFor(() => expect(props.setContent).toHaveBeenCalledWith(native));
  expect(props.live.synchronize).toHaveBeenCalledTimes(1);
});

it("drops an activation that waited through a newer edit and autosave", async () => {
  const original = { slides: [{ id: "slide-1", title: "Original" }] };
  const native = { slides: [{ id: "slide-1", title: "Native text" }] };
  const edited = { slides: [{ id: "slide-1", title: "Newer saved text" }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ state: "opened", content: native }))));
  const props = fixture(original);
  props.live.unsynchronizedChanges = 1;
  const hook = renderHook(() => useArtifactNativeSync(props));
  await waitFor(() => expect(hook.result.current.nativeProjectionReady).toBe(true));
  expect(hook.result.current.nativeProjectionOverrideRef.current).toBeUndefined();
  props.currentSnapshotRef.current = { ...props.currentSnapshotRef.current, content: edited };
  props.live.liveValue.content = edited;
  props.live.modelSnapshot.value.content = edited;
  props.live.unsynchronizedChanges = 0;
  hook.rerender();
  await waitFor(() => expect(hook.result.current.nativeProjectionReady).toBe(false));
  expect(props.live.synchronize).not.toHaveBeenCalled();
  expect(props.setContent).not.toHaveBeenCalled();
});

it("drops a waiting activation event after newer shared content arrives", async () => {
  const original = { slides: [{ id: "slide-1", title: "Original" }] };
  const edited = { slides: [{ id: "slide-1", title: "Peer edit" }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ state: "opened" }))));
  const props = fixture(original);
  props.live.unsynchronizedChanges = 1;
  const hook = renderHook(() => useArtifactNativeSync(props));
  await act(async () => undefined);
  act(() => spectraBus.emit("artifact.lensActivated", { artifactId: props.artifactId, projection: original }));
  props.currentSnapshotRef.current = { ...props.currentSnapshotRef.current, content: edited };
  props.live.liveValue.content = edited;
  props.live.modelSnapshot.value.content = edited;
  props.live.unsynchronizedChanges = 0;
  hook.rerender();
  expect(props.live.synchronize).not.toHaveBeenCalled();
  expect(props.setContent).not.toHaveBeenCalled();
});

it("retires a temporary override when the shared projection is normalised or edited", async () => {
  const native = { slides: [{ id: "slide-1", title: "Native text" }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ state: "opened", content: native }))));
  const props = fixture({ slides: [] });
  const hook = renderHook(() => useArtifactNativeSync(props));
  await waitFor(() => expect(props.setContent).toHaveBeenCalledWith(native));
  expect(hook.result.current.nativeProjectionOverrideRef.current).toEqual(native);
  const normalised = { ...native, settings: { aspectRatio: "16:9" } };
  props.live.liveValue.content = normalised;
  props.live.modelSnapshot.value.content = normalised;
  hook.rerender();
  expect(hook.result.current.nativeProjectionOverrideRef.current).toBeUndefined();
  const edited = { slides: [{ id: "slide-1", title: "Next edit" }] };
  props.live.liveValue.content = edited;
  props.live.modelSnapshot.value.content = edited;
  hook.rerender();
  expect(hook.result.current.nativeProjectionOverrideRef.current).toBeUndefined();
  expect(props.live.synchronize).toHaveBeenCalledTimes(1);
});

/** A Word work whose room still holds `unsaved` edits; the server answers every write with `answer`. */
function writing(unsaved: number, options: { file?: boolean; answer?: Record<string, unknown> } = {}) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const { action } = JSON.parse(String(init.body)) as { action: string };
    asked.push(action);
    return new Response(JSON.stringify(action === "open" ? { state: "opened" } : options.answer ?? { state: "unchanged" }));
  }));
  const room = { unsaved };
  const props = {
    ...fixture({ blocks: [{ id: "p1", text: "Before" }] }, "Word"),
    replicas: options.file === false ? undefined : [{ kind: "local" as const, state: "current" as const, revision: "r1" }],
  } as Parameters<typeof useArtifactNativeSync>[0];
  props.live = { ...props.live, unsynchronizedChanges: unsaved, transport: { getSyncSnapshot: () => ({ unsynchronizedChanges: room.unsaved }) } };
  const type = (text: string) => {
    const content = { blocks: [{ id: "p1", text }] };
    props.live = { ...props.live, unsynchronizedChanges: room.unsaved, modelSnapshot: { initialized: true, validity: "valid", value: { content } } };
    return { content };
  };
  const roomSaves = () => { room.unsaved = 0; props.live = { ...props.live, unsynchronizedChanges: 0 }; };
  return { props, room, type, roomSaves, writes: () => asked.filter((action) => action === "materialize").length };
}

it.each([["with its file on a computer", true], ["kept only online", false]])(
  "writes a Word file %s once the room has saved the edit, not before", async (_where, file) => {
    const work = writing(0, { file });
    const hook = renderHook(() => useArtifactNativeSync(work.props));
    await act(async () => undefined);
    const before = work.writes();
    work.room.unsaved = 2;
    const edit = work.type("Before and after");
    hook.rerender();
    // The editor's own save is done at once; the room still holds the words.
    await act(async () => hook.result.current.queueNativeMaterialization(edit));
    expect(work.writes()).toBe(before);
    work.roomSaves();
    hook.rerender();
    await waitFor(() => expect(work.writes()).toBe(before + 1));
    hook.rerender();
    await act(async () => undefined);
    expect(work.writes()).toBe(before + 1);
  });

it("keeps the file coming while someone types without a pause, and still writes the last words", async () => {
  const work = writing(2);
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  try {
    const hook = renderHook(() => useArtifactNativeSync(work.props));
    const save = async (seconds: number, text: string) => {
      clock.mockReturnValue(1_000_000 + seconds * 1_000);
      const edit = work.type(text);
      hook.rerender();
      await act(async () => hook.result.current.queueNativeMaterialization(edit));
    };
    await save(0, "a"); await save(4, "a b"); await save(8, "a b c");
    expect(work.writes()).toBe(0);
    await save(11, "a b c d");
    expect(work.writes()).toBe(1);
    await save(14, "a b c d e");
    expect(work.writes()).toBe(1);
    // Nothing was typed after this, so only the room's save can bring the last words.
    work.roomSaves();
    hook.rerender();
    await waitFor(() => expect(work.writes()).toBe(2));
  } finally { clock.mockRestore(); }
});

it("does not take an answer from before the room saved for a write of these words", async () => {
  const work = writing(2, { answer: { state: "cloud_saved" } });
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  try {
    const hook = renderHook(() => useArtifactNativeSync(work.props));
    const edit = work.type("The whole paragraph");
    hook.rerender();
    await act(async () => hook.result.current.queueNativeMaterialization(edit));
    clock.mockReturnValue(1_011_000);
    await act(async () => hook.result.current.queueNativeMaterialization(edit));
    expect(work.writes()).toBe(1);
    work.roomSaves();
    hook.rerender();
    await waitFor(() => expect(work.writes()).toBe(2));
  } finally { clock.mockRestore(); }
});

it("writes the earlier text back when a long edit is undone after part of it reached the file", async () => {
  const work = writing(0);
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  try {
    const hook = renderHook(() => useArtifactNativeSync(work.props));
    await waitFor(() => expect(work.writes()).toBe(1));
    work.room.unsaved = 2;
    for (const seconds of [0, 11]) {
      clock.mockReturnValue(1_000_000 + seconds * 1_000);
      const edit = work.type("Before and a long addition");
      hook.rerender();
      await act(async () => hook.result.current.queueNativeMaterialization(edit));
    }
    expect(work.writes()).toBe(2);
    work.type("Before");
    work.roomSaves();
    hook.rerender();
    await waitFor(() => expect(work.writes()).toBe(3));
  } finally { clock.mockRestore(); }
});
