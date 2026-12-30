/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation as triggeredMutation } from "./orgNodeMutation";

const modules = import.meta.glob("./**/*.ts");

/* Through the triggered db, as every save does. */
const rename = triggeredMutation({
  args: { id: v.id("spectraArtifacts"), title: v.string() },
  handler: (ctx, { id, title }) => ctx.db.patch(id, { title, updatedAt: Date.now() + 1 }),
}) as unknown as { _handler: (ctx: MutationCtx, args: { id: Id<"spectraArtifacts">; title: string }) => Promise<void> };

type Fixture = {
  owner: typeof ownerIdentity;
  peer: typeof peerIdentity;
  foreign: typeof foreignIdentity;
  unverified: typeof unverifiedIdentity;
  ownerAccountId: Id<"accounts">;
  peerAccountId: Id<"accounts">;
  foreignAccountId: Id<"accounts">;
  artifactId: Id<"spectraArtifacts">;
  containerArtifactId: Id<"spectraArtifacts">;
  pinnedVersionId: Id<"spectraArtifactVersions">;
  schoolId: Id<"schools">;
  foreignSchoolId: Id<"schools">;
};

const ownerIdentity = {
  subject: "authority-owner",
  email: "owner@authority.test",
  emailVerified: true,
};
const peerIdentity = {
  subject: "authority-peer",
  email: "peer@authority.test",
  emailVerified: true,
};
const foreignIdentity = {
  subject: "authority-foreign",
  email: "foreign@other-school.test",
  emailVerified: true,
};
const unverifiedIdentity = {
  subject: "authority-unverified",
  email: "peer@authority.test",
  emailVerified: false,
};

async function seedFixture(t: ReturnType<typeof convexTest>): Promise<Fixture> {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Authority School",
      slug: `authority-${crypto.randomUUID()}`,
      verifiedDomains: ["authority.test"],
      status: "active",
      timezone: "Europe/Madrid",
      policyVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    const foreignSchoolId = await ctx.db.insert("schools", {
      name: "Other School",
      slug: `other-${crypto.randomUUID()}`,
      verifiedDomains: ["other-school.test"],
      status: "active",
      timezone: "Europe/Madrid",
      policyVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    const ownerAccountId = await ctx.db.insert("accounts", {
      clerkId: ownerIdentity.subject,
      email: ownerIdentity.email,
      emailVerified: true,
      name: "Owner",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const peerAccountId = await ctx.db.insert("accounts", {
      clerkId: peerIdentity.subject,
      email: peerIdentity.email,
      emailVerified: true,
      name: "Peer",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const foreignAccountId = await ctx.db.insert("accounts", {
      clerkId: foreignIdentity.subject,
      email: foreignIdentity.email,
      emailVerified: true,
      name: "Foreign",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.insert("schoolMemberships", {
      accountId: ownerAccountId,
      schoolId,
      role: "teacher",
      status: "active",
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId: peerAccountId,
      schoolId,
      role: "student",
      status: "active",
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId: foreignAccountId,
      schoolId: foreignSchoolId,
      role: "student",
      status: "active",
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const artifactId = await ctx.db.insert("spectraArtifacts", {
      ownerAccountId,
      schoolId,
      resourceClass: "resource",
      nativeFormat: "docx",
      compatibilityProfile: "strict-native",
      blueprintKey: "resource",
      title: "Authority fixture",
      summary: "A deliberately scoped authority test resource.",
      content: { blocks: [{ type: "paragraph", text: "private content" }] },
      contentHash: "a".repeat(64),
      textIndex: "private content",
      tags: [],
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const containerArtifactId = await ctx.db.insert("spectraArtifacts", {
      ownerAccountId,
      schoolId,
      resourceClass: "resource",
      nativeFormat: "docx",
      compatibilityProfile: "strict-native",
      blueprintKey: "resource",
      title: "Container fixture",
      content: { blocks: [{ type: "paragraph", text: "container content" }] },
      contentHash: "c".repeat(64),
      textIndex: "container content",
      tags: [],
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const pinnedVersionId = await ctx.db.insert("spectraArtifactVersions", {
      artifactId,
      ownerAccountId,
      schoolId,
      source: "manual",
      snapshotStrategy: "normalized",
      after: {
        title: "Authority fixture pinned",
        summary: "Pinned source",
        tags: [],
        content: { blocks: [{ type: "paragraph", text: "pinned content" }] },
      },
      summary: "Pinned source",
      name: "Pinned authority fixture",
      createdAt: now,
    });

    return {
      owner: ownerIdentity,
      peer: peerIdentity,
      foreign: foreignIdentity,
      unverified: unverifiedIdentity,
      ownerAccountId,
      peerAccountId,
      foreignAccountId,
      artifactId,
      containerArtifactId,
      pinnedVersionId,
      schoolId,
      foreignSchoolId,
    };
  });
}

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

describe("ordinary student and peer authority boundaries", () => {
  it("grants only the invited level, enforces school scope, and revokes access", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);

    const invitation = await t.withIdentity(fixture.owner).mutation(api.authority.invite, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
      inviteeAccountId: fixture.peerAccountId,
      level: "read",
      message: "Read-only peer review",
    });
    const accepted = await t.withIdentity(fixture.peer).mutation(
      api.authority.acceptShareInvitation,
      { invitationId: invitation.invitationId },
    );

    const peerAccess = await t.withIdentity(fixture.peer).query(api.authority.access, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
    });
    expect(peerAccess).toMatchObject({
      allowed: true,
      level: "read",
      reason: "grant",
    });
    expect(peerAccess.capabilities).toEqual(["read", "use", "comment"]);
    expect(peerAccess.capabilities).not.toContain("modify");
    expect(peerAccess.capabilities).not.toContain("share");

    const peerArtifact = await t.withIdentity(fixture.peer).query(api.spectraArtifacts.get, {
      artifactId: fixture.artifactId,
    });
    expect(peerArtifact).toMatchObject({
      accessLevel: "read",
      ownership: "shared",
      isShared: true,
    });

    const foreignAccess = await t.withIdentity(fixture.foreign).query(api.authority.access, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
    });
    expect(foreignAccess).toMatchObject({
      allowed: false,
      level: null,
      reason: "school_boundary",
    });
    await expect(
      t.withIdentity(fixture.foreign).query(api.spectraArtifacts.get, {
        artifactId: fixture.artifactId,
      }),
    ).rejects.toThrow();

    await t.withIdentity(fixture.owner).mutation(api.authority.revoke, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
      grantId: accepted.grantId,
    });
    const afterRevoke = await t.withIdentity(fixture.peer).query(api.authority.access, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
    });
    expect(afterRevoke).toMatchObject({
      allowed: false,
      level: null,
      reason: "private",
    });
  });


  it("rejects inviting yourself even when you can share", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);
    await expect(
      t.withIdentity(fixture.owner).mutation(api.authority.invite, {
        resourceType: "artifact",
        resourceId: fixture.artifactId,
        inviteeAccountId: fixture.ownerAccountId,
        level: "modify",
      }),
    ).rejects.toThrow(/SHARING_OWNER_INVARIANT|SHARING_SELF_INVARIANT/);
  });

  it("derives restricted-link eligibility from a verified identity and preserves expiry, revocation, and native privacy", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);
    const tokenHash = "b".repeat(64);

    const created = await t.withIdentity(fixture.owner).mutation(api.authority.createPublicLink, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
      tokenHash,
      domainRestriction: "Authority.Test",
    });

    expect(await t.query(api.authority.publicProjection, { tokenHash })).toEqual({
      access: "sign_in_required",
    });
    const trustedProjection = await t.withIdentity(fixture.peer).query(
      api.authority.publicProjection,
      { tokenHash },
    );
    expect(trustedProjection).toMatchObject({
      resourceType: "artifact",
      level: "read",
      artifact: { title: "Authority fixture", blueprintKey: "resource" },
    });
    expect(trustedProjection?.artifact?.content).toEqual({
      blocks: [{ type: "paragraph", text: "private content" }],
    });
    expect(
      await t.withIdentity(fixture.foreign).query(
        api.authority.publicProjection,
        { tokenHash },
      ),
    ).toEqual({ access: "domain_restricted" });
    expect(
      await t.withIdentity(fixture.unverified).query(
        api.authority.publicProjection,
        { tokenHash },
      ),
    ).toEqual({ access: "email_unverified" });

    // Another artifact standing in it isn't part of the link: not even its name.
    await t.run((ctx) => ctx.db.patch(fixture.artifactId, { content: { nodes: [{ id: "n", type: "embed", semanticLabel: "Private diary", content: { embedId: "e", label: "Private diary" } }] } }));
    expect((await t.withIdentity(fixture.peer).query(api.authority.publicProjection, { tokenHash }))?.artifact?.content).toEqual({ nodes: [{ id: "n", type: "embed", content: { embedId: "e" } }] });

    await t.withIdentity(fixture.owner).mutation(api.authority.revokePublicLink, {
      linkId: created.linkId,
    });
    expect(
      await t.withIdentity(fixture.peer).query(api.authority.publicProjection, {
        tokenHash,
      }),
    ).toBeNull();

    const expiredHash = "e".repeat(64);
    const expired = await t.withIdentity(fixture.owner).mutation(
      api.authority.createPublicLink,
      {
        resourceType: "artifact",
        resourceId: fixture.artifactId,
        tokenHash: expiredHash,
      },
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(expired.linkId, { expiresAt: Date.now() - 1 });
    });
    expect(
      await t.withIdentity(fixture.foreign).query(api.authority.publicProjection, {
        tokenHash: expiredHash,
      }),
    ).toBeNull();

    const unrestrictedHash = "u".repeat(64);
    await t.withIdentity(fixture.owner).mutation(api.authority.createPublicLink, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
      tokenHash: unrestrictedHash,
    });
    const foreignPublic = await t.withIdentity(fixture.foreign).query(
      api.authority.publicProjection,
      { tokenHash: unrestrictedHash },
    );
    expect(foreignPublic).toMatchObject({
      resourceType: "artifact",
      level: "read",
      artifact: { title: "Authority fixture" },
    });
    expect(foreignPublic?.artifact).not.toHaveProperty("contentHash");
    expect(foreignPublic?.artifact).not.toHaveProperty("deviceId");
    expect(foreignPublic?.artifact).not.toHaveProperty("mountId");
    expect(foreignPublic?.artifact).not.toHaveProperty("relativePath");
  });

  it("sends an open page the work again only when it changed", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);
    const tokenHash = "q".repeat(64);
    const owner = t.withIdentity(fixture.owner);
    await owner.mutation(api.authority.createPublicLink, { resourceType: "artifact", resourceId: fixture.artifactId, tokenHash });
    const look = async (known?: string) =>
      (await t.query(api.authority.publicProjection, { tokenHash, ...(known === undefined ? {} : { known }) })) as { access?: string; tag?: string; artifact?: { title: string } } | null;

    expect(await look()).not.toHaveProperty("tag");
    const first = await look("");
    expect(first).toMatchObject({ tag: expect.any(String), artifact: { title: "Authority fixture" } });
    expect(await look(first!.tag)).toEqual({ access: "unchanged" });

    await t.run((ctx) => rename._handler(ctx as unknown as MutationCtx, { id: fixture.artifactId, title: "Renamed" }));
    const second = await look(first!.tag);
    expect(second).toMatchObject({ artifact: { title: "Renamed" } });
    expect(second!.tag).not.toBe(first!.tag);

    // Knowing the tag opens nothing: a link that closed stays closed.
    await t.run(async (ctx) => {
      const membership = await ctx.db.query("schoolMemberships").withIndex("by_account_status", (q) => q.eq("accountId", fixture.ownerAccountId).eq("status", "active")).unique();
      await ctx.db.patch(membership!._id, { status: "ended" });
    });
    expect(await look(second!.tag)).toBeNull();
  });

  it("shows on a space's link only what its maker owns, or what its owner has public too", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);
    const { workspaceId, theirs } = await t.run(async (ctx) => {
      const now = Date.now();
      const workspaceId = await ctx.db.insert("spectraWorkspaces", {
        ownerAccountId: fixture.ownerAccountId, schoolId: fixture.schoolId, title: "Shared space", status: "active", defaultView: "cards", createdAt: now, updatedAt: now, lastActivityAt: now,
      });
      const { _id: _one, _creationTime: _two, ...mine } = (await ctx.db.get(fixture.artifactId))!;
      const theirs = await ctx.db.insert("spectraArtifacts", { ...mine, ownerAccountId: fixture.peerAccountId, title: "A classmate's work" });
      const inside = { accountId: fixture.ownerAccountId, parentId: null, orderKey: "a", createdAt: now, updatedAt: now };
      await ctx.db.insert("orgNodes", { ...inside, kind: "workspace", sourceId: workspaceId, name: "Shared space" });
      for (const sourceId of [fixture.artifactId, theirs])
        await ctx.db.insert("orgNodes", { ...inside, kind: "work", sourceId, name: "work", workspaceContextId: workspaceId, accessProjection: true });
      return { workspaceId, theirs };
    });
    const tokenHash = "s".repeat(64);
    await t.withIdentity(fixture.owner).mutation(api.authority.createPublicLink, { resourceType: "workspace", resourceId: workspaceId, tokenHash });
    const look = async (known = "") => {
      const seen = (await t.query(api.authority.publicProjection, { tokenHash, known })) as { access?: string; tag: string; artifacts: Array<{ title: string }> };
      return { ...seen, titles: seen.artifacts?.map((each) => each.title).sort() };
    };
    const first = await look();
    expect(first.titles).toEqual(["Authority fixture"]);

    // An open page notices when the classmate makes it public, and when they take that back.
    const peer = t.withIdentity(fixture.peer);
    const own = await peer.mutation(api.authority.createPublicLink, { resourceType: "artifact", resourceId: theirs, tokenHash: "u".repeat(64) });
    const second = await look(first.tag);
    expect(second.titles).toEqual(["A classmate's work", "Authority fixture"]);
    await peer.mutation(api.authority.revokePublicLink, { linkId: own.linkId });
    expect((await look(second.tag)).titles).toEqual(["Authority fixture"]);
  });

  it("closes anonymous public links when the creator leaves or the school is suspended", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);
    const tokenHash = "p".repeat(64);
    await t.withIdentity(fixture.owner).mutation(api.authority.createPublicLink, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
      tokenHash,
    });
    expect(await t.query(api.authority.publicProjection, { tokenHash })).toMatchObject({
      artifact: { title: "Authority fixture" },
    });
    expect(await t.query(api.authority.resolvePublicLink, { tokenHash })).toMatchObject({
      resourceId: fixture.artifactId,
    });

    const membershipId = await t.run(async (ctx) => {
      const membership = await ctx.db
        .query("schoolMemberships")
        .withIndex("by_account_status", (q) =>
          q.eq("accountId", fixture.ownerAccountId).eq("status", "active"),
        )
        .unique();
      await ctx.db.patch(membership!._id, { status: "ended" });
      return membership!._id;
    });
    expect(await t.query(api.authority.publicProjection, { tokenHash })).toBeNull();
    expect(await t.query(api.authority.resolvePublicLink, { tokenHash })).toBeNull();

    await t.run(async (ctx) => {
      await ctx.db.patch(membershipId, { status: "active" });
      await ctx.db.patch(fixture.schoolId, { status: "suspended" });
    });
    expect(await t.query(api.authority.publicProjection, { tokenHash })).toBeNull();

    await t.run(async (ctx) => {
      await ctx.db.patch(fixture.schoolId, { status: "active" });
      await ctx.db.patch(fixture.ownerAccountId, { status: "deactivated" });
    });
    expect(await t.query(api.authority.publicProjection, { tokenHash })).toBeNull();

    await t.run(async (ctx) => {
      await ctx.db.patch(fixture.ownerAccountId, { status: "active" });
    });
    expect(await t.query(api.authority.publicProjection, { tokenHash })).toMatchObject({
      artifact: { title: "Authority fixture" },
    });
  });

  it("rechecks source authority for live and pinned embeds after a peer grant is revoked", async () => {
    const t = setupTest();
    const fixture = await seedFixture(t);

    const sourceInvitation = await t.withIdentity(fixture.owner).mutation(
      api.authority.invite,
      {
        resourceType: "artifact",
        resourceId: fixture.artifactId,
        inviteeAccountId: fixture.peerAccountId,
        level: "read",
      },
    );
    const containerInvitation = await t.withIdentity(fixture.owner).mutation(
      api.authority.invite,
      {
        resourceType: "artifact",
        resourceId: fixture.containerArtifactId,
        inviteeAccountId: fixture.peerAccountId,
        level: "modify",
      },
    );
    const sourceGrant = await t.withIdentity(fixture.peer).mutation(
      api.authority.acceptShareInvitation,
      { invitationId: sourceInvitation.invitationId },
    );
    await t.withIdentity(fixture.peer).mutation(
      api.authority.acceptShareInvitation,
      { invitationId: containerInvitation.invitationId },
    );

    const live = await t.withIdentity(fixture.peer).mutation(api.artifactEmbeds.create, {
      containerType: "artifact",
      containerId: fixture.containerArtifactId,
      containerRegionId: "body:live",
      sourceArtifactId: fixture.artifactId,
      mode: "compact",
      interaction: "read",
      versionPolicy: "live",
      contextPolicy: "summary",
    });
    const pinned = await t.withIdentity(fixture.peer).mutation(api.artifactEmbeds.create, {
      containerType: "artifact",
      containerId: fixture.containerArtifactId,
      containerRegionId: "body:pinned",
      sourceArtifactId: fixture.artifactId,
      mode: "compact",
      interaction: "read",
      versionPolicy: "pinned",
      pinnedVersionId: fixture.pinnedVersionId,
      contextPolicy: "summary",
    });

    const beforeRevoke = await t.withIdentity(fixture.peer).query(
      api.artifactEmbeds.getProjection,
      { embedId: live.embedId },
    );
    const pinnedBeforeRevoke = await t.withIdentity(fixture.peer).query(
      api.artifactEmbeds.getProjection,
      { embedId: pinned.embedId },
    );
    expect(beforeRevoke).toMatchObject({
      state: "ready",
      // A reader of the source sees it, but cannot edit it where it is embedded.
      canEditSource: false,
      source: { snapshot: { content: { blocks: [{ type: "paragraph", text: "private content" }] } } },
    });
    // Its owner may change it, so they can edit it in place.
    expect(
      await t.withIdentity(fixture.owner).query(api.artifactEmbeds.getProjection, {
        embedId: live.embedId,
      }),
    ).toMatchObject({ state: "ready", canEditSource: true });
    expect(pinnedBeforeRevoke).toMatchObject({
      state: "ready",
      version: { versionId: fixture.pinnedVersionId },
      source: { snapshot: { content: { blocks: [{ type: "paragraph", text: "pinned content" }] } } },
    });

    await t.withIdentity(fixture.owner).mutation(api.authority.revoke, {
      resourceType: "artifact",
      resourceId: fixture.artifactId,
      grantId: sourceGrant.grantId,
    });
    expect(
      await t.withIdentity(fixture.peer).query(api.artifactEmbeds.getProjection, {
        embedId: live.embedId,
      }),
    ).toMatchObject({ state: "no_access", canRequestAccess: true });
    expect(
      await t.withIdentity(fixture.peer).query(api.artifactEmbeds.getProjection, {
        embedId: pinned.embedId,
      }),
    ).toMatchObject({ state: "no_access", canRequestAccess: true });
  });
});
