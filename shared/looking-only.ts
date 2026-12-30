/*
 * Spectra open inside ChatGPT or Claude over a connection that may only read
 * (docs/MCP.md, "A connection that only reads"). Its token comes from a Clerk template
 * of its own, `convex-read`, which adds `access: "read"`. Nothing the page
 * sends can take that away, so the mark is checked where every public function
 * starts (convex/functions.ts) and wherever access is worked out (convex/authorityShared.ts).
 */

export const LOOKING_ONLY = "ASSISTANT_READ_ONLY: This connection can only read. Open Spectra itself to change something, or connect again and allow changes.";

export const looksOnly = (identity: object | null | undefined) => (identity as { access?: unknown } | null | undefined)?.access === "read";

export const LOOKING_TEMPLATE = "convex-read";
/** On a request passed on for such a page, so our own routes ask Convex with that token too. */
export const LOOKING_HEADER = "x-spectra-looking";

type Asked = { auth?: { getUserIdentity(): Promise<object | null> } };

export async function refuseLookingOnly(ctx: unknown) {
  if (looksOnly(await (ctx as Asked).auth?.getUserIdentity())) throw new Error(LOOKING_ONLY);
}
