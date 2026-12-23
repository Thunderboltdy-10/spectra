import { v } from "convex/values";
import { query } from "./functions";

/*
 * Stacks are gone; folders replaced them. A tab still running the app from
 * before asks for a stack's works and would break without an answer, so this
 * says there are none. Delete it in the next release after this one.
 */
export const members = query({
  args: { stackIds: v.array(v.string()) },
  handler: async () => [],
});
