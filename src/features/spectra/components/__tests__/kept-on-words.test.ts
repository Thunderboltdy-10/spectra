import { describe, expect, it } from "vitest";
import { keptOnComputerWords, whereKept } from "../kept-on-words";

describe("an artifact kept on a computer, where it can't be shown", () => {
  it("names whose computer it is on, never calling someone else's the reader's", () => {
    expect(whereKept({ deviceName: "Study laptop" })).toBe("“Study laptop”");
    expect(whereKept({})).toBe("your computer");
    expect(whereKept({ owner: "Ana" })).toBe("Ana’s computer");
    expect(whereKept({ owner: "Marcos" })).toBe("Marcos’ computer");
  });

  it("says how to see it, with a way there only when there is one", () => {
    const mine = keptOnComputerWords("Document", {}, "not-connected");
    expect(mine.title).toBe("This document is kept on your computer");
    expect(mine).toMatchObject({ how: expect.stringMatching(/connected/), next: "computers", again: true });
    expect(keptOnComputerWords("Document", {}, "ready", true).next).toBeUndefined();
    expect(keptOnComputerWords("PDF", { deviceName: "Mac", nameOnly: true }, "ready")).toMatchObject({ next: "open", again: false });
    const theirs = keptOnComputerWords("Document", { owner: "Ana" }, "not-connected");
    expect(theirs).toEqual({ title: "This document is kept on Ana’s computer", how: "It shows here once they move it online.", again: false });
  });
});
