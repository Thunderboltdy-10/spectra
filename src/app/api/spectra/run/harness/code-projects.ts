import type { CodeProjectsPort } from "@/features/spectra/ai/harness/backend";
import { oneRuntimeStatus } from "@/features/spectra/ai/harness/subscription-runtime";
import { projectItemContent, projectItemSummary } from "@/features/spectra/code/project-item";
import { mutate, query } from "./io";

/*
 * The person's code projects for open_code (convex/codeProjects.ts). A project
 * is a folder on one of their computers, with an item in the Library that says
 * so. One the AI opens has that item from then on, like one opened on the page.
 */

type Row = { artifactId: string; title: string; place?: { projectId: string; computer: string; computerId?: string }; copyId?: string };
type Create = (item: { title: string; content: Record<string, unknown>; summary: string; toolCallId: string }, signal: AbortSignal) => Promise<{ id: string; title: string }>;

const NAMES = [["codex", "Codex"], ["claude", "Claude"]] as const;
const STATUS_MS = 6_000;

export function codeProjectsPort(run: { actorClerkId: string; /** The project this conversation is the chat of. */ own?: { artifactId: string; title: string; placed: boolean } }, create: Create): CodeProjectsPort {
  const { actorClerkId } = run;
  const list = () => query<unknown & object, Row[]>("codeProjects:list", { actorClerkId }).catch(() => [] as Row[]);
  return {
    find: async (ref) => {
      const name = ref.trim().toLocaleLowerCase();
      const rows = await list();
      const found = rows.find((row) => row.artifactId === ref || row.place?.projectId === ref) ?? rows.find((row) => row.title.trim().toLocaleLowerCase() === name);
      return found ? { artifactId: found.artifactId, title: found.title, ...(found.place ? { projectId: found.place.projectId, computer: found.place.computer } : {}), ...(found.copyId ? { copyId: found.copyId } : {}) } : null;
    },
    keep: async ({ projectId, name, computer, artifactId, toolCallId }, signal) => {
      const place = { projectId, computer: computer.name, ...(computer.id ? { computerId: computer.id } : {}) };
      const known = (await list()).find((row) => row.place?.projectId === projectId || row.artifactId === artifactId);
      if (known?.place?.projectId === projectId) return { artifactId: known.artifactId, title: known.title };
      // The chat of a project that has no folder yet: this is its folder.
      const at = known ?? (run.own && !run.own.placed ? { artifactId: run.own.artifactId, title: run.own.title } : null);
      const item: { artifactId: string; title: string } = at ?? (await create({ title: name, content: projectItemContent(projectId, computer.name), summary: projectItemSummary(computer.name), toolCallId }, signal).then(({ id, title }) => ({ artifactId: id, title })));
      const kept = await mutate<object, { artifactId?: string } | null>("codeProjects:set", { actorClerkId, artifactId: item.artifactId, place });
      return { artifactId: kept?.artifactId ?? item.artifactId, title: item.title };
    },
    offers: async () => {
      const me = await query<unknown & object, { accountId?: unknown } | null>("identity:me", { actorClerkId }).catch(() => null);
      const accountId = me?.accountId ? String(me.accountId) : undefined;
      const ready = await Promise.all(
        NAMES.map(async ([provider, label]) => {
          const status = await Promise.race([
            oneRuntimeStatus(provider, accountId, false).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), STATUS_MS)),
          ]);
          return status?.[provider]?.state === "ready" ? [{ provider, label }] : [];
        }),
      );
      return ready.flat();
    },
  };
}
