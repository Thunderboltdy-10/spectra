import { describe, expect, it } from "vitest";
import { codexVersion } from "../subscription-runtime";

describe("the Codex version", () => {
  it("comes from Codex's own userAgent", () => {
    expect(codexVersion({ userAgent: "codex_cli_rs/0.173.0 (Windows 10.0.26200; x86_64) spectra/0.1.0" })).toBe("0.173.0");
    expect(codexVersion({ userAgent: "spectra" })).toBeUndefined();
    expect(codexVersion({})).toBeUndefined();
  });
});
