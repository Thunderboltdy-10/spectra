import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { checkSignIn, startSignIn } from "@/lib/connectors/github/sign-in";

/** Signing in at GitHub with a code: gives the code, then says whether it was typed there. */
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { accountId } = await requireAccount();
    const body = (await request.json().catch(() => ({}))) as { do?: unknown; id?: unknown };
    return NextResponse.json(body.do === "check" ? await checkSignIn(accountId, String(body.id ?? "")) : await startSignIn(accountId));
  }, request);
}
