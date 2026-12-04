import { documentFromMarkdown } from "../src/features/spectra/ai/harness/authoring/document";
import { sequentialIdFactory } from "../src/features/spectra/ai/harness/authoring/shared";
import { syllabusById, syllabusVariant, type BundledSyllabus, type SyllabusLevel } from "../shared/syllabus";
import { guideMarkdown, type GuideArea } from "../shared/syllabus/guides";
import type { QueryCtx } from "./_generated/server";

/*
 * The words of a class's course documents. They are never stored per student:
 * a syllabus artifact is a small row naming a course, a level and a part, and
 * whoever opens it reads the one shared copy. The syllabus part is the official
 * guide's syllabus under the bundled overview (shared/syllabus); the assessment
 * part is the guide's assessment and internal assessment pages; the reference
 * part its command terms and glossary. A course without a stored guide shows
 * the bundled overview alone. Built documents are kept for the life of the
 * isolate, keyed by what they were built from.
 */

export type SyllabusPart = GuideArea;
type SyllabusRef = { id: string; level?: SyllabusLevel; part?: SyllabusPart };

const built = new Map<string, unknown>();
const MAX_BUILT = 64;

function remember(key: string, make: () => unknown) {
  if (!built.has(key)) {
    if (built.size >= MAX_BUILT) built.delete(built.keys().next().value!);
    built.set(key, make());
  }
  return built.get(key) ?? null;
}

const toDocument = (markdown: string) => documentFromMarkdown(markdown, undefined, sequentialIdFactory());

/** The bundled overview: its opening words and section map, for one level. */
function overview(entry: BundledSyllabus, level?: SyllabusLevel) {
  return syllabusVariant(entry, level).markdown;
}

/** The guide a course reads, when one is stored. */
export async function guideForCourse(ctx: QueryCtx, courseId: string) {
  const course = await ctx.db
    .query("syllabusGuideCourses")
    .withIndex("by_course", (q) => q.eq("courseId", courseId))
    .first();
  if (!course) return null;
  return await ctx.db
    .query("syllabusGuides")
    .withIndex("by_guide", (q) => q.eq("guideId", course.guideId))
    .first();
}

/** A course document's content, or null when the course is unknown. */
export async function syllabusDocument(ctx: QueryCtx, syllabus: SyllabusRef) {
  const entry = syllabusById(syllabus.id);
  if (!entry) return null;
  const part = syllabus.part ?? "syllabus";
  const guide = await guideForCourse(ctx, entry.id);
  const key = `${entry.id}|${syllabus.level ?? ""}|${part}|${entry.version}|${guide?.sourceSha ?? "-"}`;
  if (built.has(key)) return built.get(key) ?? null;
  if (!guide) return part === "syllabus" ? remember(key, () => toDocument(overview(entry, syllabus.level))) : null;
  const entries = guide.outline.filter((item) => item.area === part);
  if (!entries.length) return part === "syllabus" ? remember(key, () => toDocument(overview(entry, syllabus.level))) : null;
  const from = Math.min(...entries.map((item) => item.start));
  const to = Math.max(...entries.map((item) => item.end));
  const segments = await ctx.db
    .query("syllabusGuideSegments")
    .withIndex("by_guide_start", (q) => q.eq("guideId", guide.guideId).gte("start", from).lt("start", to))
    .take(1_000);
  const words = guideMarkdown(guide.outline, segments, part);
  const markdown =
    part === "syllabus"
      ? `${overview(entry, syllabus.level).split(/\n#\s/)[0]!.trim()}\n\n*From the ${guide.title}.*\n\n${words}`
      : `*From the ${guide.title}.*\n\n${words}`;
  return remember(key, () => toDocument(markdown));
}

/** What a stored artifact shows: a course document's shared words, or its own content. */
export async function contentOf<T extends { content?: unknown; syllabus?: SyllabusRef }>(ctx: QueryCtx, artifact: T) {
  return (artifact.syllabus && (await syllabusDocument(ctx, artifact.syllabus))) || artifact.content;
}
