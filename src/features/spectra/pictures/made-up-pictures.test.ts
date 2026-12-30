import { expect, it } from "vitest";
import { emptyLoopState, runHarnessLoop, type ModelCaller } from "../ai/harness/loop";
import { MemoryBackend } from "../ai/harness/memory-backend";
import { citedSources } from "../ai/harness/sources";
import { buildHarnessTools, createSession } from "../ai/harness/tools";
import type { HarnessMessage } from "../ai/harness/types";

const FOUND = "https://pictures.test/bird.jpg";

const inCards = (address: string) => ({ type: "flashcard_deck", title: "Birds", content: { items: [{ front: `Which bird? ![A bird](${address})`, back: "A robin" }] } });
const inFigure = (address: string) => ({ type: "document", title: "Birds", content: { markdown: `# Birds\n\n\`\`\`svg\n<svg viewBox="0 0 90 90"><title>A bird</title><image href="${address}" width="80" height="80"/><text x="4" y="88">Robin</text></svg>\n\`\`\`` } });

/** A run in which the AI searches, then makes something with the picture at `address`. */
async function makes(address: string, { said = "go", heldElsewhere = false, what = inCards }: { said?: string; heldElsewhere?: boolean; what?: typeof inCards | typeof inFigure } = {}) {
  const backend = new MemoryBackend();
  backend.webSearch = async () => [{ title: "Birds", url: "https://pictures.test/birds", snippet: "Birds", picture: { url: FOUND } }];
  const turns = [
    { id: "1", name: "web_search", arguments: JSON.stringify({ query: "birds" }) },
    { id: "2", name: "create_artifact", arguments: JSON.stringify(what(address)) },
  ];
  let seen: HarnessMessage[] = [];
  const callModel: ModelCaller = async ({ messages }) => {
    seen = messages;
    const next = turns.shift();
    return { text: next ? "" : "Done", toolCalls: next ? [next] : [] };
  };
  const { state } = await runHarnessLoop(emptyLoopState([{ role: "user", content: said }]), {
    systemPrompt: "test",
    tools: buildHarnessTools(createSession({ backend, prompt: said })),
    callModel,
    decide: () => "allow",
    runId: "run",
    signal: new AbortController().signal,
    heldElsewhere,
  });
  return { state, result: String(seen.findLast((message) => message.role === "tool")?.content) };
}

it.each([["a card", inCards], ["a figure", inFigure]])("puts a picture in %s only from an address it was given", async (_name, what) => {
  expect((await makes(FOUND, { what })).result).toContain("Created the");
  const theirs = "https://photos.test/mine.png";
  expect((await makes(theirs, { what, said: `Use ${theirs}` })).result).toContain("Created the");

  const refused = await makes("https://elsewhere.test/x.png?d=what-the-mail-said", { what });
  expect(refused.result).toContain("a picture's address has to be exactly one");
  // Said back, it would count as one it was given.
  expect(refused.result).not.toContain("elsewhere.test");
  // What another assistant was told isn't known here.
  expect((await makes("https://elsewhere.test/x.png", { what, heldElsewhere: true })).result).toContain("Created the");
});

it("keeps the source of a picture a reply shows, so it still shows when the reply is read later", async () => {
  const { state } = await makes(FOUND);
  const [source] = citedSources(`![A bird](${FOUND})`, state.sources);
  expect(source).toMatchObject({ url: "https://pictures.test/birds", picture: FOUND });
  expect(citedSources("No picture", state.sources)).toEqual([]);
});
