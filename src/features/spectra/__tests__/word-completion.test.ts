import { afterEach, describe, expect, it } from "vitest";
import { completionFor } from "../writing/complete";
import { useWordList, WordList } from "../writing/spelling";
import { mayTry, noteFailure, resetAttempts } from "../writing/proofing/word-files";

// A small list in the shipped format: sorted, each word followed by its tier (0 commonest).
const LIST = ["photo4", "photograph3", "photosynthesis5", "the0", "their0", "there0", "therefore1", "thermometer4", "unbelievable3", "unbelievably5"].join("\n");

describe("WordList.complete", () => {
  const list = new WordList(LIST);
  it("offers the commonest word two letters longer or more", () => {
    expect(list.complete("ther", 3)).toBe("therefore");
    expect(list.complete("photos", 5)).toBe("photosynthesis");
    expect(list.complete("photos", 3)).toBeNull();
    expect(list.complete("zz")).toBeNull();
  });
});

describe("completionFor", () => {
  useWordList(LIST);
  it("completes at a word's end, in the case typed", () => {
    expect(completionFor("It is unbel", "", "", "en")).toEqual({ rest: "ievable", word: "unbelievable" });
    expect(completionFor("UNBEL", "", "", "en")?.word).toBe("UNBELIEVABLE");
    expect(completionFor("Unbel", "", "", "en")?.word).toBe("Unbelievable");
  });
  it("prefers the writing's own words, and offers nothing mid-word, after a mention or for short starts", () => {
    expect(completionFor("as Bourdieu said, Bou", "", "Bourdieu wrote. as Bourdieu said, Bou", "en")?.word).toBe("Bourdieu");
    expect(completionFor("unbel", "ief", "", "en")).toBeNull();
    expect(completionFor("@unbel", "", "", "en")).toBeNull();
    expect(completionFor("un", "", "", "en")).toBeNull();
  });
  it("offers no English word in Spanish or French writing, only the writing's own", () => {
    expect(completionFor("es unbel", "", "", "es")).toBeNull();
    expect(completionFor("la fotosín", "", "la fotosíntesis es la fotosín", "es")?.word).toBe("fotosíntesis");
  });
});

describe("word list downloads", () => {
  afterEach(resetAttempts);
  it("wait longer after each failure, then stop", () => {
    expect(mayTry("fr", 0)).toBe(true);
    noteFailure("fr", 0);
    expect(mayTry("fr", 4_000)).toBe(false);
    expect(mayTry("fr", 5_000)).toBe(true);
    noteFailure("fr", 5_000);
    expect(mayTry("fr", 30_000)).toBe(false);
    expect(mayTry("fr", 35_000)).toBe(true);
    noteFailure("fr", 35_000);
    expect(mayTry("fr", 155_000)).toBe(true);
    noteFailure("fr", 155_000);
    expect(mayTry("fr", 10_000_000)).toBe(false);
    expect(mayTry("es", 0)).toBe(true);
  });
});
