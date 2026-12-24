import { describe, expect, it } from "vitest";
import { developmentKey, PEOPLE } from "./test-person.mjs";

describe("test people", () => {
  it("are only ever made with a development key", () => {
    expect(developmentKey({ CLERK_SECRET_KEY: "sk_test_a" })).toBe("sk_test_a");
    expect(developmentKey({}, 'CLERK_SECRET_KEY="sk_test_b"\n')).toBe("sk_test_b");
    expect(() => developmentKey({ CLERK_SECRET_KEY: "sk_live_a" }, "CLERK_SECRET_KEY=sk_test_b")).toThrow(/not a development key/);
    expect(() => developmentKey({})).toThrow(/No CLERK_SECRET_KEY/);
  });

  it("have addresses nobody owns", () => {
    for (const person of Object.values(PEOPLE)) expect(person.email).toMatch(/\+clerk_test@example\.com$/);
  });
});
