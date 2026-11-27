import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { condenseExport, parseExport, rankConversations, readExportFile, suggestedPicks, type ExportConversation } from "../passport/exports";
import { looksLikePassport, passportApp, passportBody, passportMessage, passportTitle, PASSPORT_END, PASSPORT_MARK } from "../passport/prompts";

const NOW = Date.UTC(2026, 10, 27);
const seconds = (ms: number) => ms / 1000;

/** A ChatGPT conversation as its export writes it: a tree walked back from current_node. */
function chatGpt(id: string, title: string, lines: string[], updated = NOW) {
  const mapping: Record<string, unknown> = { root: { id: "root", message: null, parent: null } };
  let parent = "root";
  lines.forEach((line, index) => {
    const node = `${id}-${index}`;
    mapping[node] = {
      id: node,
      parent,
      message: { author: { role: index % 2 ? "assistant" : "user" }, content: { content_type: "text", parts: [line] }, metadata: {} },
    };
    parent = node;
  });
  // A branch the person left: never read.
  mapping.abandoned = { id: "abandoned", parent: "root", message: { author: { role: "user" }, content: { content_type: "text", parts: ["old branch"] } } };
  return { id, title, create_time: seconds(updated - 86_400_000), update_time: seconds(updated), current_node: parent, mapping };
}

describe("passport exports", () => {
  it("reads a ChatGPT export along the branch the person last saw", () => {
    const parsed = parseExport([chatGpt("a", "Biology IA", ["Help me plan my IA", "Sure, here is a plan", "Next step?", "Write the method"])]);
    expect(parsed?.app).toBe("ChatGPT");
    const [conversation] = parsed!.conversations;
    expect(conversation!.title).toBe("Biology IA");
    expect(conversation!.turns.map((turn) => turn.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(conversation!.turns.some((turn) => turn.text === "old branch")).toBe(false);
    expect(conversation!.updatedAt).toBe(NOW);
  });

  it("reads Claude's conversations and its projects", () => {
    const parsed = parseExport(
      [
        {
          uuid: "c1",
          name: "",
          created_at: "2026-11-20T10:00:00Z",
          updated_at: "2026-11-21T10:00:00Z",
          chat_messages: [
            { sender: "human", text: "Explain elasticity of demand" },
            { sender: "assistant", text: "", content: [{ type: "text", text: "Elasticity measures…" }] },
          ],
        },
      ],
      [
        { uuid: "p1", name: "Econ EE", description: "My extended essay", docs: [{ filename: "outline.md", content: "1. Intro" }] },
        { uuid: "p2", name: "Starter", is_starter_project: true, description: "Example" },
      ],
    );
    expect(parsed?.app).toBe("Claude");
    const titles = parsed!.conversations.map((item) => item.title);
    expect(titles).toContain("Explain elasticity of demand");
    expect(titles).toContain("Project: Econ EE");
    expect(titles).not.toContain("Project: Starter");
    expect(parsed!.conversations.find((item) => item.id === "c1")!.turns[1]!.text).toBe("Elasticity measures…");
  });

  it("knows nothing else", () => {
    expect(parseExport([{ hello: "world" }])).toBeNull();
    expect(parseExport({})).toBeNull();
  });

  it("puts steady, recent work ahead of a passing question and suggests only real conversations", () => {
    const make = (id: string, exchanges: number, daysAgo: number): ExportConversation => {
      const turns = Array.from({ length: exchanges * 2 }, (_, index) => ({ role: index % 2 ? ("assistant" as const) : ("user" as const), text: "x".repeat(200) }));
      return { id, title: id, app: "ChatGPT", createdAt: 0, updatedAt: NOW - daysAgo * 86_400_000, turns, chars: turns.length * 200 };
    };
    const ranked = rankConversations([make("quick", 1, 1), make("old", 12, 400), make("ia", 12, 2)], NOW);
    expect(ranked[0]!.id).toBe("ia");
    expect(ranked.findIndex((item) => item.id === "quick")).toBeGreaterThan(0);
    expect(suggestedPicks(ranked)).not.toContain("quick");
  });

  it("condenses the ticked conversations, keeping a long one's start and end, and lists the rest by title", () => {
    const long = Array.from({ length: 200 }, (_, index) => `line ${index} ${"y".repeat(400)}`);
    const parsed = parseExport([chatGpt("long", "Long essay", long), chatGpt("other", "Other chat", ["Hi", "Hello"])])!;
    const { text, chosen, listed } = condenseExport(parsed, ["long"], 20_000);
    expect(chosen).toBe(1);
    expect(listed).toBe(1);
    expect(text.startsWith("SPECTRA PASSPORT v1")).toBe(true);
    expect(text.endsWith("END OF PASSPORT")).toBe(true);
    expect(text).toContain("line 0 ");
    expect(text).toContain("line 199 ");
    expect(text).toContain("the middle of this conversation is left out");
    expect(text).toContain("- Other chat (");
    expect(text.length).toBeLessThan(24_000);
  });

  it("reads the zip as it came, or its conversations.json alone", () => {
    const json = JSON.stringify([chatGpt("z", "Zipped", ["Question", "Answer"])]);
    expect(readExportFile("conversations.json", strToU8(json))?.conversations[0]!.title).toBe("Zipped");
    const zip = zipSync({ "export/conversations.json": strToU8(json), "export/chat.html": strToU8("<html></html>") });
    expect(readExportFile("export.zip", zip)?.conversations[0]!.title).toBe("Zipped");
    expect(() => readExportFile("empty.zip", zipSync({ "readme.txt": strToU8("nothing") }))).toThrow(/no conversations\.json/);
  });
});

describe("passport prompts", () => {
  const pasted = `Sure! Here it is.\n\n${PASSPORT_MARK} v1\nApp: ChatGPT (GPT-5)\nTitle: Physics IA\n\n## About me\nIB student.\n\n${PASSPORT_END}\n\nLet me know if…`;

  it("reads which app wrote it, falling back to the one chosen", () => {
    expect(passportApp(pasted)).toBe("ChatGPT");
    expect(passportApp("App: Claude Opus")).toBe("Claude");
    expect(passportApp("App: Gemini 3")).toBe("Gemini");
    expect(passportApp("no app line", "Claude")).toBe("Claude");
  });

  it("keeps the passport and drops the chat around it", () => {
    expect(looksLikePassport(pasted)).toBe(true);
    expect(looksLikePassport("hello there")).toBe(false);
    const body = passportBody(pasted);
    expect(body.startsWith(PASSPORT_MARK)).toBe(true);
    expect(body.endsWith(PASSPORT_END)).toBe(true);
    expect(passportBody("## About me\nPlain")).toBe("## About me\nPlain");
    expect(passportTitle(pasted)).toBe("Physics IA");
  });

  it("tells Memory what it was given", () => {
    expect(passportMessage("everything", "Other")).toContain("from another AI");
    expect(passportMessage("project", "Claude", { title: "Econ EE" })).toContain("from Claude: Econ EE");
    expect(passportMessage("export", "ChatGPT", { chosen: 1, listed: 40 })).toContain("I ticked 1 conversation to bring; the titles of 40 others");
  });
});
