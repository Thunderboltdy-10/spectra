import { describe, expect, it } from "vitest";
import { nextOnGitHub, plainMessage } from "../project/changes";
import { repositoryName } from "../project/git-dialogs";
import type { CodeChangedFile, CodeRepo } from "../protocol";

const file = (path: string, kind: CodeChangedFile["kind"] = "changed"): CodeChangedFile => ({ path, kind, added: 1, removed: 0 });
const repo = (over: Partial<CodeRepo> = {}): CodeRepo => ({ git: true, branch: "main", branches: ["main"], begun: true, remote: "ana/game", ahead: 0, behind: 0, changed: 0, alone: false, ...over });

describe("a commit nobody named", () => {
  it("says what changed", () => {
    expect(plainMessage([file("src/a.ts", "added")])).toBe("Add a.ts");
    expect(plainMessage([file("a.ts"), file("b.ts", "added")])).toBe("Change a.ts and b.ts");
    expect(plainMessage([file("a", "removed"), file("b", "removed"), file("c", "removed")])).toBe("Remove a and 2 more");
  });
});

describe("the next step with GitHub", () => {
  const next = (over: Partial<CodeRepo>, repository: string | null = "ana/game") => nextOnGitHub({ repo: repo(over), repository, pull: null });
  it("is one at a time, and nothing when all is there", () => {
    expect(next({}, null)).toBe("publish");
    expect(next({ begun: false }, null)).toBeNull();
    expect(next({ ahead: 2 })).toBe("push");
    expect(next({ branch: "levels", ahead: null })).toBe("push");
    expect(next({ behind: 1 })).toBe("pull");
    expect(next({ branch: "levels" })).toBe("open-pull");
    expect(next({})).toBeNull();
  });
  it("asks for no second pull request", () => {
    const pull = { number: 1, url: "", title: "", draft: false, state: "open" as const, checks: { failed: 0, waiting: 0, passed: 0 } };
    expect(nextOnGitHub({ repo: repo({ branch: "levels" }), repository: "ana/game", pull })).toBeNull();
  });
});

it("a repository's name is one GitHub takes", () => {
  expect(repositoryName("Ana’s Snake game!")).toBe("ana-s-snake-game");
  expect(repositoryName("Año nuevo")).toBe("ano-nuevo");
  expect(repositoryName("...")).toBe("project");
});
