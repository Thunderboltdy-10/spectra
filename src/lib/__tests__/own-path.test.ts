import { expect, it } from "vitest";
import { ownPath, returnPath } from "../own-path";

it("only goes on to a path on this site", () => {
  for (const own of ["/home", "/library/abc?tab=1#top", "/api/spectra/connectors/google/callback?code=1"]) expect(ownPath(own)).toBe(true);
  for (const away of ["//evil.test", "/\\evil.test", "/\t/evil.test", "https://evil.test", "javascript:alert(1)", ""]) expect(ownPath(away)).toBe(false);
});

it("reads redirect_url as a path here: what Clerk writes in full too, another site never", () => {
  const host = "app.example.test";
  expect(returnPath("/join?token=a", host)).toBe("/join?token=a");
  expect(returnPath("https://app.example.test/connect-assistant?request=a#b", host)).toBe("/connect-assistant?request=a#b");
  for (const away of [undefined, "", "//evil.test", "/\\evil.test", "https://evil.test/home", "https://app.example.test.evil.test/", "https://app.example.test@evil.test/", "https://app.example.test//evil.test", "https://other.example.test/", "javascript:alert(1)", "https://"])
    expect(returnPath(away, host), away).toBeUndefined();
  expect(returnPath("https://app.example.test/home", null)).toBeUndefined();
});
