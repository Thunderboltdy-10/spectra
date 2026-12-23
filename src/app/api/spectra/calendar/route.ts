import { NextRequest, NextResponse } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { badRequest, ok } from "@/lib/http";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { CALENDAR_CURSOR_ARGS } from "../../../../../shared/calendar-pagination";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, maximum = 20_000) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function finite(value: unknown) {
  const candidate = typeof value === "string" ? Number(value) : value;
  return typeof candidate === "number" && Number.isFinite(candidate)
    ? candidate
    : undefined;
}

/** A release can change what a calendar looks like, so it starts everyone's copy afresh. */
const RELEASE = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local";

/** The calendar the browser holds, when this release sent it. */
function heldTag(request: NextRequest) {
  const held = request.headers.get("if-none-match")?.match(/^(?:W\/)?"([^"]{1,1000})"$/)?.[1];
  return held?.startsWith(`${RELEASE}/`) ? held.slice(RELEASE.length + 1) : undefined;
}

/**
 * A calendar is about 300 KB and rarely changes between two looks, so the
 * browser keeps its copy and asks each time whether it still holds. The tag
 * names the account, so another person's copy never answers.
 */
export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireActor();
    const from = finite(request.nextUrl.searchParams.get("from"));
    const to = finite(request.nextUrl.searchParams.get("to"));
    if (from === undefined || to === undefined || to <= from)
      return badRequest("Calendar requires a valid time range.");
    const args: Record<string, unknown> = { from, to };
    const targetItemId = request.nextUrl.searchParams.get("targetItemId");
    const targetTitle = request.nextUrl.searchParams.get("targetTitle");
    const limit = finite(request.nextUrl.searchParams.get("limit"));
    if (targetItemId?.trim()) args.targetItemId = targetItemId.trim();
    if (targetTitle?.trim()) args.targetTitle = targetTitle.trim();
    if (limit !== undefined) args.limit = limit;
    if (request.nextUrl.searchParams.get("phaseOnly") === "1") args.phaseOnly = true;
    for (const key of [...Object.values(CALENDAR_CURSOR_ARGS), "targetCursor"]) {
      const cursor = request.nextUrl.searchParams.get(key);
      if (cursor) args[key] = cursor;
    }
    const known = heldTag(request);
    const { tag, overview } = await convexQuery<object, { tag: string; overview: unknown }>("calendar:overviewSince", { ...args, ...(known ? { known } : {}) });
    const headers = { ETag: `W/"${RELEASE}/${tag}"`, "Cache-Control": "private, no-cache" };
    if (overview === null) return new NextResponse(null, { status: 304, headers });
    return NextResponse.json({ data: overview }, { headers });
  }, request);
}

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireActor();
    const body = object(await request.json());
    const action = text(body.action, 100);
    if (action === "ensureMigration")
      return ok({
        data: await convexMutation("calendar:ensureLegacyMigration", {}),
      });
    if (action === "createPersonalItem") {
      const kind = ["personal_event", "task", "milestone", "reminder"].includes(
        String(body.kind),
      )
        ? String(body.kind)
        : "personal_event";
      return ok({
        data: await convexMutation("calendar:createPersonalItem", {
          kind,
          title: text(body.title, 500),
          notes: text(body.notes) || undefined,
          startAt: finite(body.startAt),
          endAt: finite(body.endAt),
          allDay: body.allDay === true,
          timezone: text(body.timezone, 100) || "UTC",
          linkedArtifactIds: Array.isArray(body.linkedArtifactIds)
            ? body.linkedArtifactIds.filter(
                (item): item is string => typeof item === "string",
              )
            : undefined,
          ...(body.plain === true ? { plain: true } : {}),
          ...(text(body.workspaceId, 180) ? { workspaceId: text(body.workspaceId, 180) } : {}),
        }),
      });
    }
    if (action === "makePlanFor")
      return ok({ data: await convexMutation("calendar:makePlanFor", { itemId: text(body.itemId, 180) }) });
    if (action === "editPersonalItem")
      return ok({
        data: await convexMutation("calendar:editPersonalItem", {
          itemId: text(body.itemId, 180),
          ...(typeof body.title === "string" ? { title: text(body.title, 500) } : {}),
          ...(typeof body.notes === "string" ? { notes: String(body.notes).slice(0, 20_000) } : {}),
          ...(Array.isArray(body.linkedArtifactIds)
            ? { linkedArtifactIds: body.linkedArtifactIds.filter((id): id is string => typeof id === "string").slice(0, 50) }
            : {}),
        }),
      });
    if (action === "scheduleTask") {
      const startAt = finite(body.startAt);
      const endAt = finite(body.endAt);
      if (startAt === undefined || endAt === undefined)
        return badRequest("Scheduling requires an exact start and end time.");
      return ok({
        data: await convexMutation("calendar:scheduleTask", {
          taskItemId: text(body.taskItemId, 180) || undefined,
          planArtifactId: text(body.planArtifactId, 180) || undefined,
          planTaskId: text(body.planTaskId, 180) || undefined,
          startAt,
          endAt,
          timezone: text(body.timezone, 100) || "UTC",
          actorKind: body.actorKind === "ai" ? "ai" : "human",
          idempotencyKey: text(body.idempotencyKey, 240) || undefined,
        }),
      });
    }
    if (action === "moveWorkBlock") {
      const startAt = finite(body.startAt);
      const endAt = finite(body.endAt);
      const expectedRevision = finite(body.expectedRevision);
      if (
        startAt === undefined ||
        endAt === undefined ||
        expectedRevision === undefined
      )
        return badRequest(
          "Moving a work block requires exact times and its current revision.",
        );
      return ok({
        data: await convexMutation("calendar:moveWorkBlock", {
          itemId: text(body.itemId, 180),
          startAt,
          endAt,
          expectedRevision,
        }),
      });
    }
    if (action === "resizeWorkBlock") {
      const endAt = finite(body.endAt);
      const expectedRevision = finite(body.expectedRevision);
      if (endAt === undefined || expectedRevision === undefined)
        return badRequest(
          "Resizing a work block requires an exact end time and its current revision.",
        );
      return ok({
        data: await convexMutation("calendar:resizeWorkBlock", {
          itemId: text(body.itemId, 180),
          endAt,
          expectedRevision,
        }),
      });
    }
    if (action === "completeWorkBlock") {
      const expectedRevision = finite(body.expectedRevision);
      if (expectedRevision === undefined)
        return badRequest(
          "Completing a work block requires its current revision.",
        );
      return ok({
        data: await convexMutation("calendar:completeWorkBlock", {
          itemId: text(body.itemId, 180),
          expectedRevision,
          ...(body.done === false ? { done: false } : {}),
        }),
      });
    }
    if (action === "removePersonalItem")
      return ok({
        data: await convexMutation("calendar:removePersonalItem", {
          itemId: text(body.itemId, 180),
        }),
      });
    return badRequest("That Calendar action is unavailable.");
  }, request);
}
