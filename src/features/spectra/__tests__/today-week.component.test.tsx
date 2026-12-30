// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CalendarItem } from "../calendar/domain/model";
import { TodayWeek } from "../today/today-week";
import { leadDay, onDay } from "../today/today-model";

const posted = vi.hoisted(() => vi.fn());
/** What their Google and Outlook calendars hold. */
const elsewhere = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock("../calendar/data/calendar-post", () => ({ calendarPost: posted }));
afterEach(() => {
  cleanup();
  posted.mockReset();
  elsewhere.items = [];
});

vi.mock("../calendar/data/use-calendar-layers", async (original) => ({ ...(await original<typeof import("../calendar/data/use-calendar-layers")>()), useCalendarLayers: () => ({ state: undefined }), useOutsideItems: () => elsewhere.items }));
vi.mock("../today/connect-calendar", () => ({ ConnectCalendar: () => null }));
vi.mock("../data/use-catalog-pages", () => ({ useWorkspaceCatalog: () => ({ items: [{ _id: "physics-workspace", title: "Physics HL" }] }) }));
vi.mock("../school/school-classes", () => ({ useDueByClass: () => ({ tasks: [] }) }));
vi.mock("../school/use-deadline-classes", () => ({ useDeadlineClasses: () => () => null }));
vi.mock("../school/open-school-task", () => ({ schoolTaskHref: (id: string) => `/school?task=${id}`, useOpenSchoolTask: () => ({ onTaskClick: vi.fn() }) }));
vi.mock("../calendar/ui/calendar-plans", () => ({ usePlanGroups: () => ({ toDo: [], own: [] }), planWorkId: () => undefined }));
vi.mock("../school/use-class-book", async (original) => ({ ...(await original<typeof import("../school/use-class-book")>()), useClassBook: () => ({ loading: false, classes: [], named: () => null, idNamed: () => null, of: () => null }) }));

const noon = new Date(2026, 9, 30, 12).getTime();
const DAY = 86_400_000;
const item = (title: string, kind: CalendarItem["kind"], startAt = noon): CalendarItem => ({ id: title, title, kind, startAt, endAt: startAt + 3_600_000, allDay: false, sourceLocked: kind === "official_event", status: "active", timePrecision: "exact", timezone: "Europe/Madrid", revision: 1, linkedWorkIds: [] });
const week = (today: CalendarItem[], later: CalendarItem[]) => render(<TodayWeek now={noon} failed={false} agenda={{ today, upcoming: [], week: later, open: [] }} />);
const lead = () => document.querySelector<HTMLElement>(".today-day[data-lead]")!;

it("opens a class's matching space from Home, and the Calendar on its day otherwise", () => {
  week([item("Physics HL", "official_event"), item("Unfiled class", "official_event"), item("Reading", "personal_event")], []);
  expect(screen.getByRole("link", { name: /Physics HL/ }).getAttribute("href")).toBe("/library?workspaceId=physics-workspace");
  expect(screen.getByRole("link", { name: /Unfiled class/ }).getAttribute("href")).toBe(`/calendar?at=${noon}`);
  expect(screen.getByRole("link", { name: /Reading/ }).getAttribute("href")).toBe(`/calendar?at=${noon}`);
  expect(screen.getByRole("link", { name: /^Today, Friday 30/ }).getAttribute("href")).toBe(`/calendar?at=${new Date(2026, 9, 30).getTime()}`);
});

it("opens on the next day with something on, and says which day that is", () => {
  week([], [item("Football", "personal_event", noon + DAY)]);
  expect(lead().textContent).toContain("Tomorrow");
  expect(lead().textContent).toContain("Football");
  cleanup();
  week([item("Breakfast", "personal_event", noon - 5 * 3_600_000)], [item("Exam", "personal_event", noon + 3 * DAY)]);
  expect(lead().textContent).toContain("In 3 days");
  expect(screen.getByText("Done for today")).toBeTruthy();
  cleanup();
  week([], []);
  expect(lead().textContent).toContain("Today");
});

it("keeps today while anything is left in it", () => {
  const entries = (...items: Pick<CalendarItem, "startAt" | "endAt" | "allDay">[]) => ({ entries: items.map((entry) => ({ item: entry })) });
  expect(leadDay([entries({ startAt: 0, endAt: 20, allDay: false }), entries({ startAt: 99, allDay: false })], 10)).toBe(0);
  expect(leadDay([entries({ startAt: 0, endAt: 5, allDay: true }), entries({ startAt: 99, allDay: false })], 10)).toBe(0);
  expect(leadDay([entries({ startAt: 0, endAt: 5, allDay: false }), entries(), entries({ startAt: 99, allDay: false })], 10)).toBe(2);
});

it("shows their other calendars on the same days, for their own app to move", () => {
  elsewhere.items = [{ ...item("Dentist", "personal_event", noon + DAY), outside: { ink: "var(--ink-green)" } }];
  week([item("Reading", "personal_event")], []);
  expect(document.querySelectorAll(".today-day")[1]!.textContent).toContain("Dentist");
  expect(screen.getByRole("link", { name: /Dentist/ }).getAttribute("draggable")).toBe("false");
});

it("moves what they added to the day it is let go on, and back when the Calendar says no", async () => {
  posted.mockRejectedValue(new Error("CALENDAR_GESTURE_CONFLICT: It moved elsewhere."));
  week([item("Physics HL", "official_event"), item("Reading", "personal_event")], []);
  expect(screen.getByRole("link", { name: /Physics HL/ }).getAttribute("draggable")).toBe("false");
  const reading = screen.getByRole("link", { name: /Reading/ });
  const start = createEvent.dragStart(reading, { dataTransfer: { setData: () => undefined } });
  fireEvent(reading, start);
  const days = [...document.querySelectorAll<HTMLElement>(".today-day")];
  fireEvent.dragOver(days[2]!, { dataTransfer: {} });
  fireEvent.drop(days[2]!, { dataTransfer: {} });
  expect(days[2]!.textContent).toContain("Reading");
  expect(posted).toHaveBeenCalledWith({ action: "moveWorkBlock", itemId: "Reading", ...onDay({ startAt: noon, endAt: noon + 3_600_000 }, new Date(2026, 10, 1).getTime()), expectedRevision: 1 });
  await waitFor(() => expect(days[0]!.textContent).toContain("Reading"));
});
