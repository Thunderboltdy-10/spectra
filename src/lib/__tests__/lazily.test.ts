import * as z from "zod";
import { expect, it, vi } from "vitest";
import { lazily } from "../lazily";

it("builds a schema on first use, once, and then works as the schema itself", () => {
  const build = vi.fn(() => z.object({ kind: z.literal("a"), n: z.number() }).strict());
  const a = lazily(build);
  const b = lazily(() => z.object({ kind: z.literal("b"), inner: a.optional() }).strict());
  const list = lazily(() => [a, b] as const, []);
  expect(build).not.toHaveBeenCalled();
  const either = z.discriminatedUnion("kind", [...list]);
  expect(either.parse({ kind: "b", inner: { kind: "a", n: 1 } })).toEqual({ kind: "b", inner: { kind: "a", n: 1 } });
  expect(either.safeParse({ kind: "b", inner: { kind: "a", n: "1" } }).success).toBe(false);
  expect(a.extend({ more: z.string() }).safeParse({ kind: "a", n: 1, more: "x" }).success).toBe(true);
  expect(Object.keys(a.shape)).toEqual(["kind", "n"]);
  expect(z.toJSONSchema(b)).toEqual(z.toJSONSchema(z.object({ kind: z.literal("b"), inner: z.object({ kind: z.literal("a"), n: z.number() }).strict().optional() }).strict()));
  expect(a instanceof z.ZodObject).toBe(true);
  expect(Array.isArray(list)).toBe(true);
  expect(list.length).toBe(2);
  expect(build).toHaveBeenCalledTimes(1);
});
