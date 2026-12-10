// @vitest-environment jsdom
import { readSpellingList } from "../../../../scripts/spelling/lists.mjs";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { Autocorrect } from "../editor/autocorrect";
import { autocorrect, ignoredAfterUndo, languageOf, type AutocorrectChoices } from "../writing/autocorrect";
import { autocorrectChoices, setAutocorrect } from "../writing/autocorrect-state";
import { proseField } from "../writing/autocorrect-mount";
import { certain, suggestions, WordList } from "../writing/spelling";
import { takeDictionary } from "../writing/proofing/dictionaries";

const list = new WordList(readSpellingList("en"));
takeDictionary("es", readSpellingList("es"));
takeDictionary("fr", readSpellingList("fr"));
const CHOICES: AutocorrectChoices = { words: true, capitals: true, punctuation: true, ignored: new Set() };
const put = (before: string, typed = " ", choices: Partial<AutocorrectChoices> = {}, sureOnly = false) => {
  const right = autocorrect(before, typed, { ...CHOICES, ...choices }, { list, language: "en", sureOnly });
  return right ? right.before + right.typed : before + typed;
};

describe("the word list", () => {
  it("knows words, their possessives and contractions", () => {
    for (const word of ["the", "colour", "color", "photosynthesis", "school's", "don't", "we're"]) expect(list.knows(word), word).toBe(true);
    for (const word of ["teh", "hypothisis", "zzqx"]) expect(list.knows(word), word).toBe(false);
  });

  it("is only certain where one word stands out", () => {
    expect(certain(list, "hypothisis")).toBe("hypothesis");
    expect(certain(list, "importnat")).toBe("important");
    expect(certain(list, "actin")).toBeNull();
    expect(certain(list, "forse")).toBeNull();
    expect(suggestions(list, "mitocondria")).toContain("mitochondria");
    expect(suggestions(list, "Enegry")[0]).toBe("Energy");
  });
});

describe("autocorrect", () => {
  it("puts slips right in the case they were written in", () => {
    expect(put("I saw teh")).toBe("I saw the ");
    expect(put("This. Teh")).toBe("This. The ");
    expect(put("we think the resutls", ".")).toBe("we think the results.");
    expect(put("we could of")).toBe("we could have ");
    expect(put("I dont", ",")).toBe("I don't,");
    expect(put("THe")).toBe("The ");
  });

  it("starts sentences with a capital, but not after a shortened word", () => {
    expect(put("then")).toBe("Then ");
    expect(put("It ended. then")).toBe("It ended. Then ");
    expect(put("It ended (“really?”) then")).toBe("It ended (“really?”) then ");
    for (const text of ["we used e.g. the", "see fig. three", "and so on... then", "x", "iPhone"]) expect(put(text)).toBe(`${text} `);
  });

  it("leaves names, addresses, code and what the person put back", () => {
    for (const text of ["I asked Bourdieu", "go to www.teh", "it is /teh", "use my_teh", "page 2teh"]) expect(put(text)).toBe(`${text} `);
    expect(put("I saw teh", " ", { ignored: new Set(["teh"]) })).toBe("I saw teh ");
    // Written that way before: it is a term here.
    expect(put("the resutls of it were good and the resutls")).toBe("the resutls of it were good and the resutls ");
    expect(put("I saw resutls", " ", {}, true)).toBe("I saw resutls ");
  });

  it("goes by the language", () => {
    expect(languageOf("yo creo que la casa es de")).toBe("spanish");
    expect(put("Yo creo que la reaccion")).toBe("Yo creo que la reacción ");
    expect(put("Yo creo que la tambien")).toBe("Yo creo que la también ");
    expect(put("Je suis très content de voir le monde avec trez")).toBe("Je suis très content de voir le monde avec trez ");
  });

  it("capitalises a lone i whatever the browser's language, but not in Spanish or French", () => {
    const at = (before: string, language: string) => {
      const right = autocorrect(before, " ", CHOICES, { list, language });
      return right ? right.before + right.typed : `${before} `;
    };
    expect(at("i", "es-ES")).toBe("I ");
    expect(at("Yes i", "fr-FR")).toBe("Yes I ");
    expect(at("And i'm", "es-ES")).toBe("And I'm ");
    expect(at("Creo que el número i", "es-ES")).toBe("Creo que el número i ");
  });

  it("puts back the accents left out in Spanish and French, only when one word is meant", () => {
    expect(put("Yo creo que la informacion")).toBe("Yo creo que la información ");
    expect(put("Yo creo que la decision")).toBe("Yo creo que la decisión ");
    expect(put("Yo creo que la casa esta")).toBe("Yo creo que la casa esta ");
    expect(put("Je pense que les eleves")).toBe("Je pense que les élèves ");
    expect(put("Je pense que les élèves de cette ecole")).toBe("Je pense que les élèves de cette école ");
    expect(put("Je pense que c'est tres")).toBe("Je pense que c'est très ");
    expect(put("Je pense que la vie est belle. elle")).toBe("Je pense que la vie est belle. Elle ");
  });

  it("goes by the paragraph's own language, not the one before it", () => {
    const after = (before: string) => {
      const right = autocorrect(before, " ", CHOICES, { list, language: "en", earlier: "We measured the rate of the reaction in the lab and wrote down the results of every trial." });
      return right ? right.before + right.typed : `${before} `;
    };
    expect(after("Los resultados del experimento")).toBe("Los resultados del experimento ");
    expect(after("Les résultats de l'expérience montrent avec la temperatura")).toBe("Les résultats de l'expérience montrent avec la temperatura ");
    expect(after("Then the teh")).toBe("Then the the ");
  });

  it("makes the quotes, dashes and symbols Word makes", () => {
    expect(put("He said ", '"')).toBe("He said “");
    expect(put("He said “yes", '"')).toBe("He said “yes”");
    expect(put("don", "'")).toBe("don’");
    expect(put("Wait..", ".")).toBe("Wait…");
    expect(put("A -", ">")).toBe("A →");
    expect(put("Add 1/2")).toBe("Add ½ ");
    expect(put("On 1/2", "/")).toBe("On 1/2/");
    expect(put("The end - really")).toBe("The end – really ");
    expect(put("Solve a - b")).toBe("Solve a - b ");
    expect(put("The end--really")).toBe("The end—really ");
    expect(put("He said ", '"', { punctuation: false })).toBe('He said "');
  });

  it("remembers the word a correction was taken back from", () => {
    expect(ignoredAfterUndo("I saw teh ", "I saw the ")).toBe("teh");
    expect(ignoredAfterUndo("then ", "Then ")).toBe("^then");
    expect(put("then", " ", { ignored: new Set(["^then"]) })).toBe("then ");
  });
});

describe("in an editor", () => {
  let editor: Editor;
  afterEach(() => editor?.destroy());
  const open = (content: string) => {
    editor = new Editor({ extensions: [StarterKit, Autocorrect], content });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  };
  const type = (text: string) => {
    for (const letter of text) {
      const { from, to } = editor.state.selection;
      if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, letter, () => editor.state.tr))) editor.view.dispatch(editor.state.tr.insertText(letter, from, to));
    }
  };
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    return Boolean(editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)));
  };

  it("is a step of its own to undo", () => {
    open("<p>I saw</p>");
    type(" teh ");
    expect(editor.getText()).toBe("I saw the ");
    editor.commands.undo();
    expect(editor.getText()).toBe("I saw teh ");
  });

  it("is taken back by Backspace, and not made again", () => {
    const kept: string[] = [];
    setAutocorrect({ ...CHOICES, ignored: new Set() }, (word) => kept.push(word));
    open("<p>I saw</p>");
    type(" teh ");
    expect(press("Backspace")).toBe(true);
    expect(editor.getText()).toBe("I saw teh ");
    expect(kept).toEqual(["teh"]);
    expect(autocorrectChoices().ignored.has("teh")).toBe(true);
    type("teh ");
    expect(editor.getText()).toBe("I saw teh teh ");
    setAutocorrect(CHOICES, () => {});
  });

  it("puts the last word right on Enter, and nothing in code", () => {
    open("<p>I saw</p>");
    type(" teh");
    press("Enter");
    expect(editor.getText()).toContain("I saw the");
    editor.destroy();
    open("<pre><code>x</code></pre>");
    type(' teh "');
    expect(editor.getText()).toContain('x teh "');
  });
});

describe("in plain fields", () => {
  it("corrects prose only", () => {
    const field = (html: string) => {
      document.body.innerHTML = html;
      return proseField(document.body.querySelector("input, textarea"));
    };
    expect(field("<textarea></textarea>")).not.toBeNull();
    expect(field('<input type="text" aria-label="Task title">')).not.toBeNull();
    for (const html of ['<input type="email">', '<input type="text" placeholder="Search Library">', '<input type="text" role="combobox">', '<textarea spellcheck="false"></textarea>', "<textarea readonly></textarea>"]) expect(field(html), html).toBeNull();
  });
});
