import type { NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { fingerprint, readGoAhead } from "@/features/spectra/code/go-ahead";
import { orConfirm } from "@/features/spectra/code/confirm-first";
import { commit, openPullRequest, projectOf, publish, pull, push, stateOf } from "@/features/spectra/code/github-server";

/** What the Changes tab does with a project's git (features/spectra/code/github-server.ts). */
export const runtime = "nodejs";
export const maxDuration = 180;

const text = (value: unknown, most: number) => (typeof value === "string" ? value.trim().slice(0, most) : "");

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { accountId } = await requireAccount();
    const body = (await request.json().catch(() => ({}))) as { artifactId?: unknown; copyId?: unknown; ask?: Record<string, unknown>; goAhead?: unknown };
    const said = readGoAhead(body.goAhead);
    const me = { accountId, ...(said ? { goAhead: await fingerprint(said.word) } : {}) };
    const ask = body.ask ?? {};
    const project = await projectOf(text(body.artifactId, 100));
    const copyId = text(body.copyId, 60) || undefined;
    const answer = async () => {
      switch (ask.do) {
        case "state":
          return await stateOf(me, project, copyId);
        case "commit": {
          const paths = Array.isArray(ask.paths) ? ask.paths.filter((path): path is string => typeof path === "string") : undefined;
          return await commit(me, project, { message: text(ask.message, 5_000), copyId, ...(paths ? { paths } : {}) });
        }
        case "push":
          return await push(me, project, copyId);
        case "pull":
          return await pull(me, project, copyId);
        case "publish":
          return await publish(me, project, { name: text(ask.name, 100), private: ask.private !== false });
        case "open-pull":
          return await openPullRequest(me, project, { title: text(ask.title, 200), body: text(ask.body, 20_000), copyId });
        default:
          throw new Error("CODE_INVALID: That isn’t something Code can do.");
      }
    };
    return await orConfirm(answer());
  }, request);
}
