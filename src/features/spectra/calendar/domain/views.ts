/** Calendar's views (04, "Calendar"): the hours grid by day or week, a month's page, and the school's timetable. */
export type CalendarView = "day" | "week" | "month" | "timetable";
export const CALENDAR_VIEWS: readonly CalendarView[] = ["day", "week", "month", "timetable"];

export function calendarViewOf(value: string | undefined): CalendarView | undefined {
  return CALENDAR_VIEWS.find((entry) => entry === value);
}
