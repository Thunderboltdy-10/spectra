/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { giveOwnEmbeds } from "./embedCopies";
import schema from "./schema";

/* A copy of what holds an embed holds an embed of its own. */

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "copier", email: "copier@example.test", emailVerified: true };

async function fixture() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const person = async (clerkId: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId, email: `${clerkId}@example.test`, emailVerified: true, name: clerkId, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const mine = await person("copier"), other = await person("other");
    const work = (ownerAccountId: typeof mine, title: string, blueprintKey = "document") => ctx.db.insert("spectraArtifacts", { ownerAccountId, schoolId, blueprintKey, title, content: {}, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now });
    const sheet = await work(mine, "Rainfall", "spreadsheet"), first = await work(mine, "Report"), second = await work(mine, "Poster"), theirs = await work(other, "Private");
    const embed = (sourceArtifactId: typeof sheet) => ctx.db.insert("artifactEmbeds", { containerType: "artifact", containerId: first, containerRegionId: "a", sourceArtifactId, schoolId, mode: "compact", interaction: "read", versionPolicy: "live", contextPolicy: "summary", displayPreferences: { show: "table", range: "A1:B4" }, createdByAccountId: mine, placementState: "confirmed", createdAt: now, updatedAt: now });
    return { sheet, first, second, theirs, embedId: await embed(sheet), closed: await embed(theirs), itself: await embed(second) };
  });
  return { t, ids, actor: t.withIdentity(identity) };
}

describe("copying embeds", () => {
  it("makes each copy an embed of its own that shows the same, and removing it leaves the first", async () => {
    const { t, ids, actor } = await fixture();
    const [copy] = await actor.mutation(api.artifactEmbeds.copyInto, { containerId: ids.second, copies: [{ embedId: ids.embedId, containerRegionId: "b" }] });
    expect(copy).not.toBe(ids.embedId);
    expect(await t.run((ctx) => ctx.db.get(copy!))).toMatchObject({ containerId: ids.second, containerRegionId: "b", sourceArtifactId: ids.sheet, displayPreferences: { show: "table", range: "A1:B4" }, placementState: "confirmed" });
    await actor.mutation(api.artifactEmbeds.remove, { embedId: copy! });
    expect((await t.run((ctx) => ctx.db.get(ids.embedId)))?.removedAt).toBeUndefined();
  });

  it("says a removed one is removed, with nothing of what it showed, so an undone delete can put it back", async () => {
    const { ids, actor } = await fixture();
    await actor.mutation(api.artifactEmbeds.removeMany, { embedIds: [ids.embedId] });
    const gone = await actor.query(api.artifactEmbeds.getProjection, { embedId: ids.embedId });
    expect(gone).toMatchObject({ state: "removed", canConfigure: true });
    expect(gone).not.toHaveProperty("source");
    await actor.mutation(api.artifactEmbeds.restore, { embedId: ids.embedId });
    expect(await actor.query(api.artifactEmbeds.getProjection, { embedId: ids.embedId })).toMatchObject({ state: "ready" });
  });

  it("leaves out what the person can't open, what would stand in itself, and what isn't there", async () => {
    const { ids, actor } = await fixture();
    const copies = [ids.closed, ids.itself, "gone", ids.embedId].map((embedId) => ({ embedId: String(embedId), containerRegionId: "c" }));
    const made = await actor.mutation(api.artifactEmbeds.copyInto, { containerId: ids.second, copies });
    expect(made.slice(0, 3)).toEqual([null, null, null]);
    expect(made[3]).toBeTruthy();
    await expect(actor.mutation(api.artifactEmbeds.copyInto, { containerId: ids.theirs, copies })).rejects.toThrow();
  });

  it("gives a copy of a whole artifact embeds of its own, wherever its content holds them", async () => {
    const { t, ids, actor } = await fixture();
    const first = String(ids.first), one = String(ids.embedId), closed = String(ids.closed);
    const written = `<p>Look:</p><div embedid="${one}" containerid="${first}" data-spectra-reference="" data-reference-id="${one}">Embed</div>`;
    const content = {
      blocks: [
        { id: "a", type: "paragraph", text: "", reference: { embedId: one, containerId: first, sourceArtifactId: String(ids.sheet), stack: [{ embedId: closed, containerId: first }] } },
        { id: "b", type: "paragraph", text: written },
      ],
    };
    const { artifactId } = await actor.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Report (copy)", content });
    const copy = await t.run((ctx) => ctx.db.get(artifactId));
    const text = JSON.stringify(copy!.content);
    const rows = await t.run((ctx) => ctx.db.query("artifactEmbeds").withIndex("by_container", (q) => q.eq("containerType", "artifact").eq("containerId", String(artifactId))).collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sourceArtifactId: ids.sheet, displayPreferences: { show: "table", range: "A1:B4" }, placementState: "confirmed" });
    expect(text).not.toContain(one);
    expect(text.split(String(rows[0]!._id))).toHaveLength(4);
    // What this person can't open stays as it was: it says so there, and they can ask.
    expect(text).toContain(closed);
    await actor.mutation(api.artifactEmbeds.remove, { embedId: rows[0]!._id });
    expect((await t.run((ctx) => ctx.db.get(ids.embedId)))?.removedAt).toBeUndefined();
  });

  it("no longer names a quiz whose question went with its embed", async () => {
    const { t, ids, actor } = await fixture();
    const quiz = (await actor.mutation(api.spectraArtifacts.create, { blueprintKey: "quiz", title: "Quiz", content: { questions: [{ id: "q", type: "short_answer", correctAnswer: "It rains", prompt: `Why?\n\n[[embed:${String(ids.embedId)}]]` }] } })).artifactId;
    const named = async () => (await actor.query(api.artifactEmbeds.shownIn, { artifactId: ids.sheet })).map((place) => place.hostId);
    expect(await named()).toContain(String(quiz));
    await t.run((ctx) => ctx.db.patch(quiz, { content: { questions: [] } }));
    expect(await named()).not.toContain(String(quiz));
  });

  it("brings an old version along only for someone who can open where it was put, or was given that content", async () => {
    const { t, ids, actor } = await fixture();
    const { pinned, versionId, hidden } = await t.run(async (ctx) => {
      const now = Date.now();
      const versionId = await ctx.db.insert("spectraArtifactVersions", { artifactId: ids.sheet, ownerAccountId: (await ctx.db.get(ids.sheet))!.ownerAccountId, after: { title: "Rainfall", content: { was: "secret" } }, summary: "First", source: "manual", createdAt: now } as never);
      const row = (await ctx.db.get(ids.embedId))!;
      const { _id, _creationTime, ...rest } = row;
      void _id; void _creationTime;
      const pin = { ...rest, versionPolicy: "pinned" as const, pinnedVersionId: versionId, contextPolicy: "none" as const };
      return { versionId, pinned: await ctx.db.insert("artifactEmbeds", pin), hidden: await ctx.db.insert("artifactEmbeds", { ...pin, containerId: ids.theirs }) };
    });
    const [mine, theirs] = await actor.mutation(api.artifactEmbeds.copyInto, { containerId: ids.second, copies: [pinned, hidden].map((embedId) => ({ embedId: String(embedId), containerRegionId: "c" })) });
    expect(await t.run((ctx) => ctx.db.get(mine!))).toMatchObject({ versionPolicy: "pinned", pinnedVersionId: versionId });
    const plain = { versionPolicy: "live", contextPolicy: "none", sourceArtifactId: ids.sheet };
    const bare = await t.run((ctx) => ctx.db.get(theirs!));
    expect(bare).toMatchObject(plain);
    expect([bare!.pinnedVersionId, bare!.displayPreferences]).toEqual([undefined, undefined]);

    const content = { blocks: [{ id: "a", type: "paragraph", text: "", reference: { embedId: String(hidden) } }] };
    const { artifactId } = await actor.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Mine", content });
    const row = () => t.run((ctx) => ctx.db.query("artifactEmbeds").withIndex("by_container", (q) => q.eq("containerType", "artifact").eq("containerId", String(artifactId))).first());
    expect(await row()).toMatchObject(plain);
    expect((await row())!.pinnedVersionId).toBeUndefined();
    // Spectra itself read it out of that artifact: a copy somebody sent, an assignment.
    const given = await actor.run((ctx) => giveOwnEmbeds(ctx, ids.second, content, ids.theirs));
    const kept = await t.run((ctx) => ctx.db.get(ctx.db.normalizeId("artifactEmbeds", given!.given[String(hidden)]!)!));
    expect(kept).toMatchObject({ versionPolicy: "pinned", pinnedVersionId: versionId });
  });
});
