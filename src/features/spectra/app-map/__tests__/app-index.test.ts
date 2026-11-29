import { describe, expect, it } from "vitest";
import { MemoryBackend } from "../../ai/harness/memory-backend";
import { emptyLoopState, runHarnessLoop } from "../../ai/harness/loop";
import { buildSystemPrompt } from "../../ai/harness/prompt";
import { buildHarnessTools, createSession } from "../../ai/harness/tools";
import type { ModelTurn } from "../../ai/harness/types";
import { APP_PAGES, DEFAULT_APP_PERSON, appIndex, describeApp, type AppIndexPerson } from "..";

const member: AppIndexPerson = DEFAULT_APP_PERSON;
const operator: AppIndexPerson = { ...member, operator: true, schoolAdmin: true, desktop: true };

describe("the AI's app index", () => {
  it("lists every page a member can use, and none they can't", () => {
    const index = appIndex(member);
    expect(index).toContain("- library:");
    expect(index).toContain("(open_in_spectra library)");
    expect(index).not.toContain("- superadmin:");
    expect(appIndex(operator)).toContain("- superadmin:");
  });

  it("stays compact: about 1,500 tokens at most", () => {
    expect(appIndex(operator).length / 4).toBeLessThan(1_500);
  });

  it("names what's new for 14 days after a release, then stops", () => {
    const released = Date.parse("2026-11-20T00:00:00Z");
    const releasedAt = (release: string) => (release === "2026.11" ? released : null);
    expect(appIndex(member, released + 3 * 86_400_000, releasedAt)).toContain("New in the last 14 days:");
    expect(appIndex(member, released + 15 * 86_400_000, releasedAt)).not.toContain("New in the last 14 days:");
  });

  it("is in every run's system prompt", () => {
    const prompt = buildSystemPrompt({ permissions: "", timeZone: "UTC", now: Date.parse("2026-11-29T09:00:00Z") });
    expect(prompt).toContain("Spectra's pages (describe_app gives any page's sections, actions and menus):");
  });
});

describe("describe_app", () => {
  it("describes a page with its sections and actions, and one section on its own", () => {
    const settings = describeApp("settings", member);
    expect(settings?.kind).toBe("page");
    const page = settings as Extract<NonNullable<typeof settings>, { kind: "page" }>;
    expect(page.sections.length).toBeGreaterThan(1);
    const first = page.sections[0]!;
    const one = describeApp(`settings#${first.id}`, member) as typeof page;
    expect(one.sections.map((section) => section.id)).toEqual([first.id]);
  });

  it("hides pages the person can't use", () => {
    expect(describeApp("superadmin", member)).toBeNull();
    expect(describeApp("superadmin", operator)).not.toBeNull();
  });

  it("is a quiet read tool the model can call, and says which pages exist when nothing matches", async () => {
    const session = createSession({ backend: new MemoryBackend(), prompt: "where is it" });
    const tools = buildHarnessTools(session);
    const tool = tools.find((entry) => entry.name === "describe_app");
    expect(tool?.effect).toBe("read");
    const turns: ModelTurn[] = [
      { text: "", toolCalls: [{ id: "c1", name: "describe_app", arguments: JSON.stringify({ query: "nowhere" }) }] },
      { text: "Done.", toolCalls: [] },
    ];
    let index = 0;
    const outcome = await runHarnessLoop(emptyLoopState([{ role: "user", content: "go" }]), {
      systemPrompt: "test",
      tools,
      callModel: async () => turns[index++]!,
      policy: () => "allow",
      runId: "run",
      signal: new AbortController().signal,
    });
    const result = JSON.stringify(outcome.state.messages);
    expect(result).toContain('Nothing in the App Map is \\"nowhere\\"');
    for (const page of APP_PAGES.filter((entry) => entry.id === "library" || entry.id === "settings")) expect(result).toContain(page.id);
  });
});
