import { isDeadline } from "./item-format";
import type { CalendarItem } from "./model";

type Timed = Pick<CalendarItem, "id" | "kind" | "startAt" | "endAt" | "allDay">;

const isLesson = (item: Timed) =>
  item.kind === "official_event" && !item.allDay && item.startAt !== undefined && item.endAt !== undefined && item.endAt > item.startAt;

/**
 * What falls due during a lesson of its own class is shown inside it rather
 * than beside it: a Physics hand-in at 8:00 belongs to the Physics class that
 * starts at 8:00. A deadline of another class (or of no known class) stays
 * beside the lesson. A moment on the line between two lessons goes to the one
 * starting.
 */
export function deadlinesInLessons<T extends Timed>(items: readonly T[], sameClass: (deadline: T, lesson: T) => boolean): Map<string, T[]> {
  const lessons = items.filter(isLesson);
  const held = new Map<string, T[]>();
  if (!lessons.length) return held;
  for (const item of items) {
    const at = item.startAt;
    if (at === undefined || item.allDay || !isDeadline(item as unknown as CalendarItem)) continue;
    const during = lessons.filter((lesson) => lesson.startAt! <= at && at < lesson.endAt!);
    const around = during.length ? during : lessons.filter((lesson) => lesson.endAt === at);
    if (!around.length) continue;
    const lesson = around.find((candidate) => sameClass(item, candidate));
    if (!lesson) continue;
    held.set(lesson.id, [...(held.get(lesson.id) ?? []), item]);
  }
  return held;
}
