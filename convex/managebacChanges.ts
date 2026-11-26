import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { managebacPlainText, managebacText } from "../shared/planner-provider-refresh";
import { mergeSchoolChange, type SchoolChangeField } from "../shared/school-change";

/*
 * What ManageBac changed in a task of the student's. The change itself is
 * already applied; this is the small before and after they are shown on the
 * task and on their Calendar until they close it. It lives on the projection,
 * so there is at most one per task and nothing to resolve.
 */

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function moment(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) return Date.parse(value);
  return undefined;
}

/** A description worth showing: a page of it is enough to read what changed. */
const TEXT_KEPT = 4_000;

/** The fields a student reads that differ between two copies of one task. */
export function schoolChangeFields(previous: unknown, next: unknown): SchoolChangeField[] {
  const before = object(previous);
  const after = object(next);
  const fields: SchoolChangeField[] = [];
  const dueBefore = moment(before.dueAt);
  const dueAfter = moment(after.dueAt);
  if (dueBefore !== dueAfter) fields.push({ field: "due", before: dueBefore, after: dueAfter });
  const titleBefore = managebacText(before.title ?? before.name, 240);
  const titleAfter = managebacText(after.title ?? after.name, 240);
  if (titleBefore && titleAfter && titleBefore !== titleAfter) fields.push({ field: "title", before: titleBefore, after: titleAfter });
  const textBefore = managebacPlainText(before.description, TEXT_KEPT);
  const textAfter = managebacPlainText(after.description, TEXT_KEPT);
  if (textBefore.replace(/\s+/g, " ") !== textAfter.replace(/\s+/g, " "))
    fields.push({ field: "description", before: textBefore || undefined, after: textAfter || undefined });
  return fields;
}

/** Keeps the change on a projection it reached, joined to one still unread. */
export async function noteSchoolChange(
  ctx: MutationCtx,
  projection: Doc<"externalProjections">,
  change: { kind: "changed"; fields: SchoolChangeField[] } | { kind: "removed" },
) {
  if (projection.projectionType !== "planner_task" || !projection.accountId || projection.state === "detached") return;
  const row = await ctx.db.get(projection._id);
  if (!row) return;
  const next =
    change.kind === "removed" ? { at: Date.now(), kind: "removed" as const } : mergeSchoolChange(row.change, change.fields, Date.now());
  if (next !== row.change) await ctx.db.patch(row._id, { change: next });
}
