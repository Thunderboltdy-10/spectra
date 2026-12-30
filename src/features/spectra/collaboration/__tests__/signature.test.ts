// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { __resetSignatures, givenSignature, roomHolds, setOwnSignature, signatureOf, SIGNATURES, wearing } from "../signature";

afterEach(__resetSignatures);
const ink = () => document.documentElement.style.getPropertyValue("--ai-ink");
/** Accounts that are all given the same colour. */
const alike = (count: number) => {
  const wanted = givenSignature("account-0");
  return Array.from({ length: 400 }, (_, index) => `account-${index}`).filter((id) => givenSignature(id) === wanted).slice(0, count);
};

describe("the colour someone goes by", () => {
  it("is the account's own, or the one they chose, on the whole page", () => {
    setOwnSignature("account-me");
    expect(ink()).toBe(`var(--sig-${givenSignature("account-me")})`);
    setOwnSignature("account-me", "coral");
    expect(signatureOf("account-me")).toBe("coral");
    expect(ink()).toBe("var(--sig-coral)");
  });

  it("changes for one of two who have the same, only while they are together, and alike on both screens", () => {
    const [a, b] = alike(2) as [string, string];
    setOwnSignature(a);
    const own = signatureOf(a);
    roomHolds("room", [{ accountId: b }, { accountId: a }]);
    expect(signatureOf(a)).not.toBe(signatureOf(b));
    const seenByA = [signatureOf(a), signatureOf(b)];
    __resetSignatures();
    setOwnSignature(b);
    roomHolds("room", [{ accountId: a }, { accountId: b }]);
    expect([signatureOf(a), signatureOf(b)]).toEqual(seenByA);
    roomHolds("room", []);
    expect([signatureOf(a), signatureOf(b)]).toEqual([own, own]);
  });

  it("stays with whoever chose it, and never takes a third person's", () => {
    const [a, b, c] = alike(3) as [string, string, string];
    const given = givenSignature(a);
    const next = SIGNATURES[(SIGNATURES.indexOf(given) + 1) % SIGNATURES.length]!;
    const worn = wearing([{ accountId: a }, { accountId: b, chosen: given }, { accountId: c, chosen: next }]);
    expect(worn.get(b)).toBe(given);
    expect(worn.get(c)).toBe(next);
    expect(new Set(worn.values()).size).toBe(3);
  });

  it("gives everyone one, also with more people than colours", () => {
    const people = Array.from({ length: 12 }, (_, index) => ({ accountId: `p-${index}` }));
    const worn = wearing(people);
    expect(worn.size).toBe(12);
    expect(new Set(worn.values()).size).toBe(SIGNATURES.length);
  });
});
