/*
 * Who each Convex call was for (docs/workspace/06-data.md, "Convex").
 *
 * Convex's log stream sends one `function_execution` event per call with its
 * duration and database bytes, but not the person. Every function built with
 * `./functions` writes one short console line instead, which the telemetry
 * Worker joins to that event by request id. Log lines cost nothing in Convex,
 * and no row is written.
 *
 * The person comes from the identity helpers as they resolve the caller, from
 * an internal function's arguments, or is "spectra" for system work. Lines are
 * written only where `SPECTRA_USAGE_LOG` is "1" (deployments with a stream).
 */

export const USAGE_LINE = "spectra:usage ";
export const AI_LINE = "spectra:ai ";

/**
 * Who a call is for when no person is: system work, nobody signed in, or a
 * signed-in caller this call never resolved (an action, whose nested calls
 * name the person; the Worker takes the best line of a request).
 */
export type Caller = string | "spectra" | "signed-out" | "unresolved";

/** The caller once known, and the school of each person whose membership was read. */
type Slot = { person?: string; schools: Map<string, string> };

/** Keyed by the call's `auth` object, which every wrapped ctx of one call shares. */
const slots = new WeakMap<object, Slot>();

function enabled() {
  return typeof process !== "undefined" && process.env.SPECTRA_USAGE_LOG === "1";
}

function slotOf(ctx: unknown): Slot | undefined {
  const auth = (ctx as { auth?: unknown } | null)?.auth;
  return auth && typeof auth === "object" ? slots.get(auth) : undefined;
}

/** The identity helpers call this once they know who is calling. */
export function noteCaller(ctx: unknown, person: string) {
  const slot = slotOf(ctx);
  if (slot && !slot.person) slot.person = person;
}

/** A person's school, once their membership is read; used if they are the caller. */
export function noteCallerSchool(ctx: unknown, person: string, school: string) {
  const slot = slotOf(ctx);
  if (slot && !slot.schools.has(person)) slot.schools.set(person, school);
}

const PERSON_ARGS = ["accountId", "ownerAccountId", "actorAccountId", "requesterAccountId"] as const;

/** An internal function's person, from its arguments. */
export function personFromArgs(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  for (const key of PERSON_ARGS) {
    const value = (args as Record<string, unknown>)[key];
    if (typeof value === "string" && value) return value;
  }
  return undefined;
}

export function usageLine(entry: { person: Caller; school?: string }) {
  return `${USAGE_LINE}${JSON.stringify(entry.school ? { p: entry.person, s: entry.school } : { p: entry.person })}`;
}

type Handler = (ctx: unknown, ...args: unknown[]) => unknown;

/**
 * Wraps a function so it writes its usage line when it ends. Public calls that
 * never resolved their caller look the person up by their sign-in, which is
 * one indexed read and only for those few functions.
 */
export function withUsageLine(handler: Handler, visibility: "public" | "internal"): Handler {
  return async (ctx, ...args) => {
    if (!enabled()) return handler(ctx, ...args);
    const auth = (ctx as { auth?: object }).auth;
    const slot: Slot = { schools: new Map() };
    if (auth) slots.set(auth, slot);
    let failed = false;
    try {
      return await handler(ctx, ...args);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      if (auth) slots.delete(auth);
      let person: Caller | undefined = slot.person;
      if (!person && visibility === "internal") person = personFromArgs(args[0]) ?? "spectra";
      if (!person && !failed) person = await signedInPerson(ctx);
      const caller = person ?? "signed-out";
      console.log(usageLine({ person: caller, school: slot.schools.get(caller) }));
    }
  };
}

async function signedInPerson(ctx: unknown): Promise<Caller | undefined> {
  type Range = { eq(field: string, value: string): unknown };
  type Db = { query(table: string): { withIndex(name: string, range: (q: Range) => unknown): { unique(): Promise<{ _id: string } | null> } } };
  const { auth, db } = ctx as { auth?: { getUserIdentity(): Promise<{ subject: string } | null> }; db?: Db };
  try {
    const identity = await auth?.getUserIdentity();
    if (!identity) return undefined;
    if (!db) return "unresolved";
    const account = await db
      .query("accounts")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
      .unique();
    return account?._id ?? "unresolved";
  } catch {
    return "unresolved";
  }
}

/** One line per AI run report: the growth it added, raw and priced. */
export function logAiUsage(entry: {
  person: string;
  school?: string;
  model: string;
  source: "spectra" | "own_subscription";
  tokens: { input: number; cachedInput: number; output: number; reasoning: number };
  micros: number;
  reportedMicros: number;
}) {
  if (!enabled()) return;
  console.log(`${AI_LINE}${JSON.stringify(entry)}`);
}

export const METER_LINE = "spectra:meter ";

/**
 * A usage meter (files kept, previews, AI tokens) as a log line the telemetry
 * Worker sums (06, "Hot spots"): Convex keeps no meter rows, only the totals
 * its limits check.
 */
export function logMeter(entry: { person?: string; school?: string; meter: string; quantity: number }) {
  if (!enabled()) return;
  console.log(`${METER_LINE}${JSON.stringify({ p: entry.person, s: entry.school, c: entry.meter, q: entry.quantity })}`);
}
