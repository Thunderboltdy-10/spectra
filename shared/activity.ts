/*
 * Whether people are using Spectra, and which parts of it: never what they
 * read, wrote or opened. One small row per person holds eight weeks of days,
 * each day one number (minutes here, and which parts of Spectra were used).
 */

export const ACTIVITY_AREAS = [
  "ask",
  "document",
  "whiteboard",
  "presentation",
  "code",
  "quiz",
  "flashcard_deck",
  "sheets",
  "planner_task",
  "calendar",
  "library",
  "school",
  "home",
  "desktop",
] as const;
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];

export const ACTIVITY_AREA_LABELS: Record<ActivityArea, string> = {
  ask: "Asked Spectra",
  document: "Documents",
  whiteboard: "Whiteboards",
  presentation: "Presentations",
  code: "Code",
  quiz: "Quizzes",
  flashcard_deck: "Flashcards",
  sheets: "Spreadsheets",
  planner_task: "Tasks",
  calendar: "Calendar",
  library: "Library",
  school: "School",
  home: "Home",
  desktop: "Desktop app",
};

/** Eight weeks. */
export const ACTIVITY_DAYS = 56;
/** How often an open, used page says so. */
export const ACTIVITY_BEAT_MS = 5 * 60_000;
/** Someone who said so this recently is here now. */
export const ACTIVITY_NOW_MS = 7 * 60_000;

const DAY_MS = 86_400_000;
const MINUTES_LIMIT = 1_024;
const ALL_AREAS = 2 ** ACTIVITY_AREAS.length - 1;

export const activityDay = (at: number) => Math.floor(at / DAY_MS);
export const activityDayStart = (day: number) => day * DAY_MS;

export const areaBit = (area: ActivityArea) => 2 ** ACTIVITY_AREAS.indexOf(area);
export const packDay = (minutes: number, areas: number) => Math.min(MINUTES_LIMIT - 1, Math.max(0, Math.round(minutes))) + areas * MINUTES_LIMIT;
export const dayMinutes = (packed: number) => packed % MINUTES_LIMIT;
export const dayAreas = (packed: number) => Math.floor(packed / MINUTES_LIMIT);
export const usedArea = (packed: number, area: ActivityArea) => (dayAreas(packed) & areaBit(area)) !== 0;

export type ActivityRow = { seenAt: number; day: number; days: number[] };

/** The row after one more "still here". Newest day first. */
export function beatActivity(row: ActivityRow | null, areas: number, at: number): ActivityRow {
  const day = activityDay(at);
  const known = Math.max(0, Math.min(ALL_AREAS, Math.floor(areas) || 0));
  const since = row ? at - row.seenAt : Infinity;
  // A longer silence was time away, not time here.
  const minutes = since <= ACTIVITY_NOW_MS ? since / 60_000 : 1;
  const days = row ? activityOn(row, day) : [];
  const today = days[0] ?? 0;
  days[0] = packDay(dayMinutes(today) + minutes, dayAreas(today) | known);
  return { seenAt: at, day, days };
}

/** A row's days as seen from `day`: index 0 is that day, 1 the one before. */
export function activityOn(row: Pick<ActivityRow, "day" | "days">, day: number): number[] {
  const behind = Math.max(0, day - row.day);
  return [...Array.from({ length: Math.min(behind, ACTIVITY_DAYS) }, () => 0), ...row.days].slice(0, ACTIVITY_DAYS);
}

export const ACTIVITY_HABITS = ["most", "some", "slipping", "gone", "never"] as const;
export type ActivityHabit = (typeof ACTIVITY_HABITS)[number];

/** How often someone comes: four days of the last seven, some of them, not this week, not this month, not yet. */
export function activityHabit(days: readonly number[] | null): ActivityHabit {
  if (!days?.some((value) => value > 0)) return days ? "gone" : "never";
  const week = days.slice(0, 7).filter((value) => value > 0).length;
  if (week >= 4) return "most";
  if (week >= 1) return "some";
  return days.slice(7, 28).some((value) => value > 0) ? "slipping" : "gone";
}

export type SchoolActivity = {
  members: number;
  roles: { student: number; teacher: number; school_admin: number };
  invited: number;
  joinedThisWeek: number;
  now: number;
  lastSeenAt?: number;
  /** People, minutes and people who asked, by day: oldest first, today last. */
  people: number[];
  minutes: number[];
  asked: number[];
  /** People by part of Spectra used in the last seven days, in ACTIVITY_AREAS order. */
  areas: number[];
  habits: Record<ActivityHabit, number>;
  /** By week, oldest first: people here, and how many of them were here the week before too. */
  weeks: Array<{ people: number; back: number }>;
  roleWeek: { student: number; teacher: number; school_admin: number };
};

export const ACTIVITY_WEEKS = ACTIVITY_DAYS / 7;

type Member = { role: "student" | "teacher" | "school_admin"; joinedAt: number; row: ActivityRow | null };

export function summariseActivity(members: readonly Member[], invited: number, at: number): SchoolActivity {
  const day = activityDay(at);
  const zeros = () => Array.from({ length: ACTIVITY_DAYS }, () => 0);
  const summary: SchoolActivity = {
    members: members.length,
    roles: { student: 0, teacher: 0, school_admin: 0 },
    invited,
    joinedThisWeek: 0,
    now: 0,
    people: zeros(),
    minutes: zeros(),
    asked: zeros(),
    areas: ACTIVITY_AREAS.map(() => 0),
    habits: { most: 0, some: 0, slipping: 0, gone: 0, never: 0 },
    weeks: Array.from({ length: ACTIVITY_WEEKS }, () => ({ people: 0, back: 0 })),
    roleWeek: { student: 0, teacher: 0, school_admin: 0 },
  };
  for (const member of members) {
    summary.roles[member.role] += 1;
    if (at - member.joinedAt <= 7 * DAY_MS) summary.joinedThisWeek += 1;
    const days = member.row ? activityOn(member.row, day) : null;
    summary.habits[activityHabit(days)] += 1;
    if (!member.row || !days) continue;
    if (at - member.row.seenAt <= ACTIVITY_NOW_MS) summary.now += 1;
    summary.lastSeenAt = Math.max(summary.lastSeenAt ?? 0, member.row.seenAt);
    const weeks = Array.from({ length: ACTIVITY_WEEKS }, () => false);
    let areas = 0;
    days.forEach((packed, back) => {
      if (!packed) return;
      const index = ACTIVITY_DAYS - 1 - back;
      summary.people[index]! += 1;
      summary.minutes[index]! += dayMinutes(packed);
      if (usedArea(packed, "ask")) summary.asked[index]! += 1;
      weeks[Math.floor(back / 7)] = true;
      if (back < 7) areas |= dayAreas(packed);
    });
    ACTIVITY_AREAS.forEach((area, index) => {
      if (areas & areaBit(area)) summary.areas[index]! += 1;
    });
    if (weeks[0]) summary.roleWeek[member.role] += 1;
    weeks.forEach((here, back) => {
      if (!here) return;
      const week = summary.weeks[ACTIVITY_WEEKS - 1 - back]!;
      week.people += 1;
      if (weeks[back + 1]) week.back += 1;
    });
  }
  return summary;
}

/** Several schools read as one. */
export function sumActivity(schools: readonly SchoolActivity[]): SchoolActivity {
  const total = summariseActivity([], 0, 0);
  for (const school of schools) {
    total.members += school.members;
    total.invited += school.invited;
    total.joinedThisWeek += school.joinedThisWeek;
    total.now += school.now;
    if (school.lastSeenAt) total.lastSeenAt = Math.max(total.lastSeenAt ?? 0, school.lastSeenAt);
    for (const role of ["student", "teacher", "school_admin"] as const) {
      total.roles[role] += school.roles[role];
      total.roleWeek[role] += school.roleWeek[role];
    }
    for (const habit of ACTIVITY_HABITS) total.habits[habit] += school.habits[habit];
    school.people.forEach((value, index) => (total.people[index]! += value));
    school.minutes.forEach((value, index) => (total.minutes[index]! += value));
    school.asked.forEach((value, index) => (total.asked[index]! += value));
    school.areas.forEach((value, index) => (total.areas[index]! += value));
    school.weeks.forEach((week, index) => {
      total.weeks[index]!.people += week.people;
      total.weeks[index]!.back += week.back;
    });
  }
  return total;
}
