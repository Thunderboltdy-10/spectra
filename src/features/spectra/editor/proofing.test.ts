import { Schema } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { readSpellingList } from "../../../../scripts/spelling/lists.mjs";
import { useWordList } from "../writing/spelling";
import { takeDictionary } from "../writing/proofing/dictionaries";
import { findAll, sameFindings, type ProofFinding, type ProofingOptions } from "./proofing";

const schema = new Schema({
  nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} },
});
const page = (...lines: string[]) => schema.node("doc", null, lines.map((line) => schema.node("paragraph", null, line ? [schema.text(line)] : [])));
const options: ProofingOptions = { enabled: () => true, documentId: () => undefined, language: () => "en" };
const words = (findings: ProofFinding[]) => findings.map((finding) => finding.word).filter(Boolean);

describe("findAll", () => {
  useWordList(readSpellingList("en"));
  takeDictionary("es", readSpellingList("es"));

  it("leaves the word the caret is in until it is finished", () => {
    const doc = page("The experiment was sucessful");
    const typing = findAll(doc, options, [], 1 + "The experiment was suc".length);
    expect(words(typing.findings)).toEqual([]);
    expect(typing.held).toBe(true);
    const after = findAll(doc, options, [], 3);
    expect(words(after.findings)).toEqual(["sucessful"]);
    // Going back into a word already marked does not unmark it.
    expect(words(findAll(doc, options, after.findings, 1 + "The experiment was suc".length).findings)).toEqual(["sucessful"]);
  });

  it("draws marks again only when a pass found something else", () => {
    const first = findAll(page("The experiment was sucessful"), options).findings;
    expect(sameFindings(findAll(page("The experiment was sucessful"), options).findings, first)).toBe(true);
    expect(sameFindings(findAll(page("Then the experiment was sucessful"), options).findings, first)).toBe(false);
    expect(sameFindings([], first)).toBe(false);
  });

  it("reads a short line in the document's language, not the writer's", () => {
    const doc = page("Conclusiones finales", "Los resultados del experimento muestran que la velocidad aumenta con la temperatura en todos los casos.", "Temperatura constante");
    expect(words(findAll(doc, options).findings)).toEqual([]);
  });
});
