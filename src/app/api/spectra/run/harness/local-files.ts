import { query } from "./io";

function stringIds(value: unknown) {
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
}

export async function localFileCountForApplicationCommand(
  _actorClerkId: string,
  command: string,
  args: Record<string, unknown>,
): Promise<number | null> {
  const targetIds = stringIds(args.targetIds);
  if (targetIds.length === 0) return 0;
  if (command === "change_sync_policy") {
    try {
      const localEffect = await query<{ workIds: string[] }, { count: number }>(
        "replicas:localEffectCount",
        { workIds: targetIds },
      );
      return localEffect.count;
    } catch {
      // Unknown local effects must not be reported as zero affected files.
      return null;
    }
  }
  if (command === "organize_library" || command === "delete_library_items") {
    try {
      const localEffect = await query<
        { nodeIds: string[] },
        { count: number }
      >("replicas:localEffectCountForNodes", {
        nodeIds: targetIds,
      });
      return localEffect.count;
    } catch {
      return null;
    }
  }
  return 0;
}
