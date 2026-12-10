import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkGrammar } from "../grammar";
import { detectLanguage } from "../language";
import { BLOCK, PackedWords, packWords } from "../packed-words";

const fix = (text: string, language: Parameters<typeof checkGrammar>[1] = "en") =>
  checkGrammar(text, language).map((issue) => ({ rule: issue.rule, found: text.slice(issue.from, issue.to), to: issue.replacements[0] }));

describe("detectLanguage", () => {
  it("tells English, Spanish, French and German apart", () => {
    expect(detectLanguage("The results of the experiment show that the rate increases with temperature.")).toBe("en");
    expect(detectLanguage("Los resultados del experimento muestran que la velocidad aumenta con la temperatura.")).toBe("es");
    expect(detectLanguage("Les résultats de l'expérience montrent que la vitesse augmente avec la température.")).toBe("fr");
    expect(detectLanguage("Die Ergebnisse des Experiments zeigen, dass die Geschwindigkeit mit der Temperatur steigt.")).toBe("de");
  });

  it("says nothing for a line too short to tell", () => {
    expect(detectLanguage("Photosynthesis")).toBeNull();
  });
});

describe("checkGrammar", () => {
  it("finds what Word's Editor finds in English, with the fix", () => {
    expect(fix("We could of finished it.")).toContainEqual({ rule: "could-of", found: "could of", to: "could have" });
    expect(fix("This is a apple and an university.")).toEqual(
      expect.arrayContaining([
        { rule: "article", found: "a", to: "an" },
        { rule: "article", found: "an", to: "a" },
      ]),
    );
    expect(fix("It took an hour, a European trip and an MRI.")).toEqual([]);
    expect(fix("The the cell divides.")).toContainEqual({ rule: "repeated-word", found: " the", to: "" });
    expect(fix("It works. then it stops.")).toContainEqual({ rule: "sentence-capital", found: "then", to: "Then" });
    expect(fix("It is better then the last one.")).toContainEqual({ rule: "then-than", found: "then", to: "than" });
    expect(fix("He don't know , i think.")).toEqual(
      expect.arrayContaining([
        { rule: "agreement", found: "don't", to: "doesn't" },
        { rule: "space-before-punctuation", found: " ", to: "" },
        { rule: "lowercase-i", found: "i", to: "I" },
      ]),
    );
    expect(fix("We did it in order to win.")).toContainEqual({ rule: "concise", found: "in order to", to: "to" });
    expect(fix("Its a good result.")).toContainEqual({ rule: "its-is", found: "Its", to: "It's" });
    expect(fix("I dont know if theyre ready, but im sure.")).toEqual(
      expect.arrayContaining([
        { rule: "apostrophe", found: "dont", to: "don't" },
        { rule: "apostrophe", found: "theyre", to: "they're" },
        { rule: "apostrophe", found: "im", to: "I'm" },
      ]),
    );
    expect(fix("Wait till it lets go, as is its wont.")).toEqual([]);
  });

  it("leaves correct writing alone", () => {
    expect(fix("Its membrane is thin, and it's clear that the cell divides (as expected) every day.")).toEqual([]);
    expect(fix("See e.g. the results in Table 2.")).toEqual([]);
  });

  it("asks for the opening mark in Spanish, and leaves French spacing alone", () => {
    expect(fix("Hola. Cómo estás?", "es")).toContainEqual({ rule: "spanish-opening", found: "", to: "¿" });
    expect(fix("Hola. ¿Cómo estás?", "es")).toEqual([]);
    expect(fix("Qu'est-ce que c'est ? C'est un test !", "fr")).toEqual([]);
  });
});

describe("PackedWords", () => {
  it("finds every word it packed, and nothing else", () => {
    const words = ["abeja", "abierto", "árbol", "casa", "casas", "cáscara", "ecuación", "ecuaciones", ...Array.from({ length: 100 }, (_, at) => `zz${String(at).padStart(3, "0")}`)].sort();
    const list = new PackedWords(packWords(words));
    for (const word of words) expect(list.has(word)).toBe(true);
    for (const word of ["arbol", "cas", "casass", "zz", "zz100", "a"]) expect(list.has(word)).toBe(false);
    expect(list.size).toBeGreaterThanOrEqual(BLOCK);
  });

  it("reads the Spanish list shipped with Spectra", () => {
    const list = new PackedWords(readFileSync("public/spelling/es.txt", "utf8"));
    for (const word of ["hablábamos", "ecuación", "también", "fotosíntesis", "casa"]) expect(list.has(word)).toBe(true);
    expect(list.has("tambien")).toBe(false);
  });
});
