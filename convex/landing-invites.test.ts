/// <reference types="vite/client" />
import { beforeEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { landingKey } from "../shared/landing-key";
import { INVITES_PER_DAY } from "./landingRequests";

const modules = import.meta.glob("./**/*.ts");
const serverKey = "k".repeat(40);
let key = "";
beforeEach(async () => {
  vi.stubEnv("SPECTRA_SECRET_BRIDGE_KEY", serverKey);
  key = await landingKey(serverKey);
});

it("lets one letter go to an address, and gives the place back when the email failed", async () => {
  const t = convexTest(schema, modules);
  const args = { key, address: "hash-a" };
  expect(await t.mutation(api.landingRequests.takeInvite, args)).toEqual({ status: "send" });
  expect(await t.mutation(api.landingRequests.takeInvite, args)).toEqual({ status: "already" });
  await t.mutation(api.landingRequests.giveBackInvite, args);
  expect(await t.mutation(api.landingRequests.takeInvite, args)).toEqual({ status: "send" });
});

it("stops at the day's limit and refuses anyone without the site's key", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (let index = 0; index < INVITES_PER_DAY; index += 1) await ctx.db.insert("landingInvites", { address: `day-${index}`, sentAt: Date.now() });
  });
  expect(await t.mutation(api.landingRequests.takeInvite, { key, address: "one-more" })).toEqual({ status: "full" });
  await expect(t.mutation(api.landingRequests.takeInvite, { key: "wrong", address: "x" })).rejects.toThrow("AUTH_SERVER_REQUIRED");
  await expect(t.mutation(api.landingRequests.takeInvite, { key: serverKey, address: "x" })).rejects.toThrow("AUTH_SERVER_REQUIRED");
});
