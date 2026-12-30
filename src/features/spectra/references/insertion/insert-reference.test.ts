import { describe, expect, it } from "vitest";
import { parseSpectraWorkUrl } from "./insert-reference";

const here = "https://spectra.example";

describe("a pasted link to an artifact", () => {
  it("is read from its own address and from the app's address with it open", () => {
    for (const link of [`${here}/library/k57abc123`, `${here}/artifacts/k57abc123/`, "/library/k57abc123", `${here}/library?artifactId=k57abc123`, `${here}/home?artifact=k57abc123`, `  ${here}/library/k57abc123?view=1 `])
      expect(parseSpectraWorkUrl(link, here)?.workId, link).toBe("k57abc123");
    expect(parseSpectraWorkUrl(`${here}/library/k57abc123#Method`, here)?.fragment).toBe("Method");
  });

  it("is nothing when it leads elsewhere or stands among other words", () => {
    for (const text of ["https://elsewhere.example/library/k57abc123", "//elsewhere.example/library/k57abc123", `see ${here}/library/k57abc123`, `${here}/library`, `${here}/calendar`, "javascript:alert(1)", `${here}/library/a%2Fb%2Fc%2Fd`, ""])
      expect(parseSpectraWorkUrl(text, here), text).toBeNull();
  });
});
