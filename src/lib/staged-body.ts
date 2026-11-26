import { NextRequest, after } from "next/server";
import { requireActor } from "./auth-server";
import { convexMutation } from "./convex-server";
import { STAGED_BODY_HEADER } from "./staged-body-header";

/**
 * The request as it was meant: one whose body was too large to send with it
 * left the body in storage (`requestSpectra`), and it is read from there. Any
 * other request comes back untouched.
 */
export async function readStagedBody<T extends Request>(request: T): Promise<T> {
  const reference = request.headers.get(STAGED_BODY_HEADER);
  if (!reference || request.method === "GET" || request.method === "HEAD") return request;
  const [stagedId, storageId] = reference.split(".");
  await requireActor();
  const { url, bytes } = await convexMutation<{ stagedId: string; storageId: string }, { url: string; bytes: number }>("stagedUploads:claim", {
    stagedId: stagedId ?? "",
    storageId: storageId ?? "",
  });
  after(() => convexMutation("stagedUploads:done", { stagedId: stagedId! }).catch(() => null));
  const held = await fetch(url, { cache: "no-store" });
  if (!held.ok || !held.body) throw new Error("UPLOAD_NOT_FOUND: What you sent did not arrive. Try again.");
  const headers = new Headers(request.headers);
  headers.delete(STAGED_BODY_HEADER);
  headers.set("content-length", String(bytes));
  return new NextRequest(request.url, { method: request.method, headers, body: held.body, duplex: "half" } as ConstructorParameters<typeof NextRequest>[1]) as unknown as T;
}

/** A route handler that also takes bodies left in storage. */
export const withStagedBody =
  <T extends Request, Rest extends unknown[]>(handler: (request: T, ...rest: Rest) => Promise<Response>) =>
  async (request: T, ...rest: Rest): Promise<Response> => {
    let whole: T;
    try {
      whole = await readStagedBody(request);
    } catch (error) {
      return new Response(error instanceof Error ? error.message.replace(/^[A-Z_]+:\s*/, "") : "What you sent did not arrive. Try again.", { status: 409 });
    }
    return handler(whole, ...rest);
  };
