import { afterEach, expect, it, vi } from "vitest";
import { gmailReadAsked } from "@/lib/connectors/google/api";
import { outlookKeptElsewhere } from "../inbox-words";

afterEach(() => vi.unstubAllEnvs());

it("explains an Outlook inbox only when every readable account is one made with a Gmail address", () => {
  const outlook = { provider: "microsoft" as const, address: "me@gmail.com", state: "active" as const };
  expect(outlookKeptElsewhere([outlook, { provider: "google", address: "me@gmail.com", state: "send_only" }])?.address).toBe("me@gmail.com");
  expect(outlookKeptElsewhere([outlook, { ...outlook, address: "me@outlook.com" }])).toBeNull();
  expect(outlookKeptElsewhere([])).toBeNull();
});

it("asks to read Gmail for everyone, for the people named, or for nobody", () => {
  vi.stubEnv("SPECTRA_GMAIL_READ", "1");
  expect(gmailReadAsked()).toBe(true);
  vi.stubEnv("SPECTRA_GMAIL_READ", "a@school.org, B@school.org");
  expect([gmailReadAsked("b@school.org"), gmailReadAsked("c@school.org"), gmailReadAsked()]).toEqual([true, false, false]);
  vi.stubEnv("SPECTRA_GMAIL_READ", "0");
  expect(gmailReadAsked("a@school.org")).toBe(false);
});
