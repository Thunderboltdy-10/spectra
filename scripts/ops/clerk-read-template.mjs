import { createClerkClient } from "@clerk/backend";

/*
 * Clerk's `convex-read` token template: the `convex` one with `access: "read"`
 * added, for Spectra open in ChatGPT or Claude over a connection that may only
 * read (docs/MCP.md, "A connection that only reads"). Run again, it brings the template
 * up to date with `convex`. A live key is only taken with --live:
 *   CLERK_SECRET_KEY=... node scripts/ops/clerk-read-template.mjs
 *   node scripts/ops/with-prod.mjs node scripts/ops/clerk-read-template.mjs --live
 */

const secretKey = process.env.CLERK_SECRET_KEY?.trim();
if (!secretKey) throw new Error("CLERK_SECRET_KEY is not set.");
if (secretKey.startsWith("sk_live_") && !process.argv.includes("--live")) throw new Error("This is production's Clerk. Add --live if that is meant.");

const clerk = createClerkClient({ secretKey });
const { data: templates } = await clerk.jwtTemplates.list({ limit: 100 });
const convex = templates.find(({ name }) => name === "convex");
if (!convex) throw new Error("There is no template called convex to copy.");
const wanted = { name: "convex-read", claims: { ...convex.claims, access: "read" }, lifetime: convex.lifetime, allowedClockSkew: convex.allowedClockSkew };
const own = templates.find(({ name }) => name === wanted.name);
if (own) await clerk.jwtTemplates.update({ templateId: own.id, ...wanted });
else await clerk.jwtTemplates.create(wanted);
console.log(`${own ? "Updated" : "Made"} convex-read: ${Object.keys(wanted.claims).join(", ")}; ${wanted.lifetime} seconds.`);
