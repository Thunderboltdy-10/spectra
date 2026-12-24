import { describe, expect, it } from "vitest";
import { keptMail, mailTrouble, type MailStatus } from "./kept-mail";

/** A mailbox whose fetch lands `takes` ms after it is asked for. */
function mailbox(start: MailStatus, landed: (at: number) => MailStatus, takes = 2_000) {
  let clock = 1_000_000_000_000;
  let askedAt: number | null = null;
  const seen = { fetches: 0, waited: 0 };
  return {
    seen,
    status: async () => (askedAt !== null && clock - askedAt >= takes ? landed(clock) : start),
    fetch: async () => { seen.fetches += 1; askedAt ??= clock; },
    pause: async (ms: number) => { clock += ms; seen.waited += ms; },
    now: () => clock,
  };
}

const NOW = 1_000_000_000_000;

describe("email asked about before Mail was ever opened", () => {
  it("is fetched, and waited for", async () => {
    const box = mailbox({ on: false, readable: 0, keptAt: null }, (at) => ({ on: true, readable: 1, keptAt: at, failed: [] }), 0);
    expect(await keptMail(box)).toMatchObject({ readable: 1, on: true });
    const slow = mailbox({ on: true, readable: 1, keptAt: null }, (at) => ({ on: true, readable: 1, keptAt: at }));
    expect((await keptMail(slow))!.keptAt).toBeGreaterThan(NOW);
    expect(slow.seen).toMatchObject({ fetches: 1 });
    expect(slow.seen.waited).toBeLessThan(4_000);
  });

  it("answers in the end when the provider says nothing", async () => {
    const box = mailbox({ on: true, readable: 1, keptAt: null }, () => null, Infinity);
    expect(await keptMail(box)).toMatchObject({ keptAt: null });
    expect(box.seen.waited).toBeLessThanOrEqual(16_000);
  });

  it("stops at once when it can't be read, and says who has to do what", async () => {
    const lost: MailStatus = { on: true, readable: 1, keptAt: null, failed: [{ address: "ana@school.example", why: "access" }] };
    const box = mailbox(lost, () => lost);
    const after = await keptMail(box);
    expect(box.seen.waited).toBe(0);
    expect(mailTrouble(after)).toMatch(/lost permission to read ana@school\.example.*Connections/);
    expect(mailTrouble({ ...lost, failed: [{ address: "a@b.example", why: "provider" }] })).toMatch(/keeps trying/);
    expect(mailTrouble({ ...lost, failed: [] })).toBeNull();
  });
});

describe("email read a moment ago", () => {
  it("is not fetched again; an older read is, without holding the answer up", async () => {
    const recent = mailbox({ on: true, readable: 1, keptAt: NOW - 60_000 }, () => null);
    await keptMail(recent);
    expect(recent.seen).toEqual({ fetches: 0, waited: 0 });
    const old = mailbox({ on: true, readable: 1, keptAt: NOW - 3_600_000 }, () => null, Infinity);
    expect(await keptMail(old)).toMatchObject({ keptAt: NOW - 3_600_000 });
    expect(old.seen.fetches).toBe(1);
    expect(old.seen.waited).toBeLessThanOrEqual(4_900);
  });

  it("is left alone when the person switched keeping off", async () => {
    const off = mailbox({ on: false, readable: 1, keptAt: null }, () => null);
    await keptMail(off);
    expect(off.seen.fetches).toBe(0);
  });
});
