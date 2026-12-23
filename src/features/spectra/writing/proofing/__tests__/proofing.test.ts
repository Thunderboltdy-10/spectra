import { readSpellingList } from "../../../../../../scripts/spelling/lists.mjs";
import { describe, expect, it } from "vitest";
import { useWordList } from "../../spelling";
import { checkParagraph } from "../check";
import { suggestWords, superlative, takeDictionary } from "../dictionaries";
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

  it("tells the close ones apart by the words only they use", () => {
    expect(detectLanguage("La casa de mi abuela está cerca de la playa y me gusta ir en verano.")).toBe("es");
    expect(detectLanguage("La célula es la unidad de los seres vivos.", "en")).toBe("es");
    expect(detectLanguage("La maison de ma grand-mère est près de la plage et j'aime y aller en été.")).toBe("fr");
    expect(detectLanguage("La casa di mia nonna è vicino alla spiaggia e mi piace andarci in estate.")).toBe("it");
    expect(detectLanguage("A casa da minha avó fica perto da praia e eu gosto de ir lá no verão.")).toBe("pt");
    expect(detectLanguage("La casa de la meva àvia és a prop de la platja però no hi vaig molt.")).toBe("ca");
    expect(detectLanguage("Photosynthesis converts light energy into chemical energy stored in glucose.")).toBe("en");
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
    const list = new PackedWords(readSpellingList("es"));
    for (const word of ["hablábamos", "ecuación", "también", "fotosíntesis", "casa"]) expect(list.has(word)).toBe(true);
    expect(list.has("tambien")).toBe(false);
  });
});

describe("checkParagraph, on what students write", () => {
  useWordList(readSpellingList("en"));
  takeDictionary("es", readSpellingList("es"));
  takeDictionary("fr", readSpellingList("fr"));
  const flagged = (text: string, fallback: Parameters<typeof checkParagraph>[1] = "en") =>
    (checkParagraph(text, fallback)?.findings ?? []).map((finding) => `${finding.rule}:${text.slice(finding.from, finding.to)}`);

  it("leaves units, labels and symbols alone, and reads a short English line as English", () => {
    for (const text of ["rad", "rad/s", "m/s", "m/s²", "arc length", "m is the mass of the car.", "Car on flat road", "3. Worked example — car turning"]) expect(flagged(text)).toEqual([]);
    expect(flagged("the car turns left at the road.")).toEqual(["sentence-capital:the"]);
    expect(checkParagraph("Le chat est dans la maison", "en")?.language).toBe("fr");
    expect(checkParagraph("El perro come en casa", "en")?.language).toBe("es");
  });

  it("leaves correct school writing alone in all three languages", () => {
    expect(flagged("Shakespeare's Macbeth explores ambition. The membrane is folded into cristae, which increase the surface area. I haven't finished because the maths exam can't wait, and it won't be a long-term problem.")).toEqual([]);
    expect(flagged("La célula vegetal tiene pared celular, vacuolas grandes y cloroplastos. Estaba cansadísimo después del partido, así que la explicación fue facilísima.", "es")).toEqual([]);
    expect(flagged("Les mitochondries produisent l'énergie de la cellule. C'est aujourd'hui qu'on rend le devoir d'histoire.", "fr")).toEqual([]);
  });

  it("finds real slips, with the word meant first", () => {
    const text = "The experiment was succesful and we recieved the results.";
    const findings = checkParagraph(text, "en")!.findings;
    expect(findings.map((finding) => text.slice(finding.from, finding.to))).toEqual(["succesful", "recieved"]);
    expect(suggestWords("en", "succesful")[0]).toBe("successful");
    expect(suggestWords("es", "fotosintesis")[0]).toBe("fotosíntesis");
    expect(flagged("La fotosintesis ocurre en los cloroplastos.", "es")).toContain("spelling:fotosintesis");
  });

  it("reads articles by sound, and a capital A as a name", () => {
    expect(fix("It is an unavailable state, an unusual one, a unit and a user.")).toEqual([]);
    expect(fix("It is an S5 defect, a D16 break and an MRI scan.")).toEqual([]);
    expect(fix("A token for artifact A opens it, on device A as well.")).toEqual([]);
    expect(fix("You created a agent.")).toContainEqual({ rule: "article", found: "a", to: "an" });
  });

  it("knows Spanish superlatives by what they are built on", () => {
    expect(superlative("cansadísimo")).toContain("cansado");
    expect(superlative("riquísima")).toContain("rica");
    expect(superlative("facilísimo")).toContain("fácil");
    expect(superlative("amabilísimas")).toContain("amables");
  });
});

describe("plain fields", () => {
  it("marks a slip in a short line, leaves the word being written, and reads each line on its own", async () => {
    const { fieldMarks } = await import("../../field-proofing");
    expect(fieldMarks("The goverment explained photosynthesis", null, "en").marks.map((mark) => mark.word)).toEqual(["goverment"]);
    expect(fieldMarks("The goverment", 13, "en").marks).toEqual([]);
    const two = fieldMarks("Plants make glucose\nThe recieved light", null, "en").marks;
    expect(two.map((mark) => [mark.word, mark.from])).toEqual([["recieved", 24]]);
  });
});

describe("words written by ear", () => {
  it("are offered what they sound like", () => {
    expect(suggestWords("en", "photosintetik")).toContain("photosynthetic");
    expect(suggestWords("en", "fotograf")).toContain("photograph");
    expect(suggestWords("en", "sycology")).toContain("psychology");
  });
});
