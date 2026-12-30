// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const did = vi.hoisted(() => ({ mark: vi.fn(async () => undefined), ask: vi.fn(async (): Promise<unknown> => ({ threadId: "chat" })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("convex/react", async (original) => ({ ...(await original<Record<string, unknown>>()), useMutation: () => did.mark }));
vi.mock("../../work-units/use-work-chat", () => ({ useWorkChat: () => ({ ask: did.ask }) }));
vi.mock("../../school/open-school-task", () => ({ useOpenSchoolTask: () => ({ open: vi.fn() }) }));
vi.mock("../../school/use-deadline-classes", () => ({ useDeadlineClasses: () => () => null }));

import { spectraBus } from "../../events";
import { briefMessages, parseBrief, type BriefContext, type BriefSuggestion } from "../daily-brief";
import { useBriefActions } from "../use-brief-actions";

beforeEach(() => vi.clearAllMocks());

const press = async (suggestion: Partial<BriefSuggestion>) => {
  const said: unknown[] = [];
  const stop = spectraBus.on("island.compose", (given) => void said.push(given));
  const { result } = renderHook(() => useBriefActions("2026-12-29", null));
  await act(async () => void (await result.current({ kind: "ask", title: "T", why: "", prompt: "Check my method", ...suggestion } as BriefSuggestion, 2)));
  stop();
  return said;
};

describe("a move on Home that Spectra does", () => {
  it.each(["make", "ask", "reply"] as const)("sends a %s at once in the chat of the work it is for", async (kind) => {
    expect(await press({ kind, workUnitId: "w1" })).toEqual([]);
    expect(did.ask).toHaveBeenCalledExactlyOnceWith("w1", "Check my method");
    expect(did.mark).toHaveBeenCalledWith({ day: "2026-12-29", index: 2 });
  });

  it.each(["make", "ask", "reply"] as const)("sends a %s at once in a new thread when it is for none", async (kind) => {
    expect(await press({ kind })).toEqual([{ fresh: true, text: "Check my method", send: true }]);
    expect(did.ask).not.toHaveBeenCalled();
  });

  it("is still to do when the work's chat didn't open", async () => {
    did.ask.mockResolvedValueOnce(null);
    await press({ workUnitId: "w1" });
    expect(did.mark).not.toHaveBeenCalled();
  });
});

describe("which work a move is for", () => {
  const context: BriefContext = { day: "2026-12-29", timeZone: "Europe/Madrid", yesterdayThreads: [], yesterdayWorks: [], recentWorks: [], today: [], due: [], later: [], places: [], late: [], open: [], going: [{ id: "unit:w1", title: "Biology IA" }] };
  const written = (forWork: unknown) => parseBrief(JSON.stringify({ ahead: "The IA is next.", suggestions: [{ kind: "ask", title: "Check the method", why: "", prompt: "Check it", forWork }] }), context).suggestions[0];

  it("is kept only when it is one still going", () => {
    expect(written("unit:w1")).toMatchObject({ workUnitId: "w1" });
    expect(written("unit:other")).not.toHaveProperty("workUnitId");
    expect(written(undefined)).not.toHaveProperty("workUnitId");
  });

  it("is asked for only when there are any", () => {
    const words = (given: BriefContext) => briefMessages(given).map((message) => message.content).join("\n");
    expect(words(context)).toContain("[unit:w1] Biology IA");
    expect(words({ ...context, going: undefined })).not.toContain("forWork");
  });
});
