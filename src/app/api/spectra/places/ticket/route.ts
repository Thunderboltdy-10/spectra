import { NextRequest } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { collaborationGatewayUrl } from "@/lib/collaboration-token";
import { convexQuery } from "@/lib/convex-server";
import { ok } from "@/lib/http";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { placeMemberId, signPlaceTicket } from "../../../../../../shared/place-ticket.mjs";

const PLACE = /^(folder|work|space):([\w-]{1,64})$/;

/** A person's way into the room of a shared folder, work or space: asked of Convex as them, each time. */
export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const actor = await requireActor({ fresh: true });
    const body = (await request.json()) as { room?: unknown; tab?: unknown; away?: unknown };
    const [room, type, id] = PLACE.exec(String(body.room ?? "")) ?? [];
    const tab = typeof body.tab === "string" ? body.tab.slice(0, 80) : "";
    const away = body.away === true;
    const key = process.env.SPECTRA_COLLAB_TOKEN_SECRET?.trim();
    if (!room || !tab || !key) return ok({ room: null });
    const under = await convexQuery<Record<string, unknown>, string[] | null>("placeRooms:room", { type, id });
    if (!under) return ok({ room: null });
    return ok({
      room,
      url: `${collaborationGatewayUrl().replace(/\/$/, "")}/_spectra/places`,
      ticket: signPlaceTicket({ room, under, sub: String(actor.accountId), id: placeMemberId(String(actor.accountId), away ? `${tab}|ai` : tab), name: actor.name, ...(away ? { away } : {}) }, key),
    });
  }, request);
}
