import { describe, expect, it } from "vitest";
import { projectNameFrom } from "../code-project-name";

describe("a new project's name", () => {
  it("is the thing asked for", () => {
    const names: Record<string, string> = {
      "Make a snake game": "Snake game",
      "Can you please build me a simple to-do app that syncs?": "To-do app",
      "I want to make a quiz about cells, with a timer": "Quiz about cells",
      "I'd like a website for my school's debate club": "Website for my school's debate club",
      "write a script in Python that renames my photos": "Script",
      "Let’s create the new Physics simulator using React": "Physics simulator",
      "hi": "Hi",
      "": "New project",
      "   \n  Tetris\nwith sounds": "Tetris",
      "a/b\\c": "A b c",
    };
    for (const [words, name] of Object.entries(names)) expect(projectNameFrom(words), words).toBe(name);
  });

  it("ends at a word when it is long", () => {
    const name = projectNameFrom("Build an interactive periodic table explorer showing every element and trend");
    expect(name).toBe("Interactive periodic table explorer");
  });
});
