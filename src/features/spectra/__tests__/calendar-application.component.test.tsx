// @vitest-environment jsdom

import { calendarPhaseCursor } from "../../../../shared/calendar-pagination";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: toastError,
    success: vi.fn(),
    message: vi.fn(),
  }),
}));

// A school task opens through the router and Convex; here it only needs to exist.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/calendar", useSearchParams: () => new URLSearchParams() }));
vi.mock("../school/open-school-task", () => ({
  schoolTaskHref: (recordId: string) => `/school?task=${recordId}`,
  useOpenSchoolTask: () => ({ open: vi.fn(), onTaskClick: () => vi.fn(), workOf: () => Promise.resolve(null) }),
}));

// Class colours come from School's live query; with none, a class is coloured by its name.
vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isAuthenticated: false, isLoading: false }), useQuery: () => undefined, useMutation: () => vi.fn() }));

import { CalendarApplication } from "../calendar/ui/calendar-application";
import { prepareConversation } from "../components/conversation-part";
import { spectraBus } from "../events";
import { asPhone } from "@/test/phone";

/** A block's title leads with its time ("09:00 – 10:00: Essay draft"); match it by the event. */
const blockTitled = (title: string) => new RegExp(`: ${title}(\.|$)`);

const ORIGINAL_TZ = process.env.TZ;

type Handler = (url: URL, init?: RequestInit) => Response | undefined;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function overview(items: unknown[] = [], timezone = "Europe/Madrid") {
  return json(200, {
    ok: true,
    data: {
      timezone,
      items,
      unscheduledTasks: [],
      partialTimeItems: [],
      sourceState: { kind: "available" },
      migration: {
        complete: true,
        migratedArtifacts: 0,
        migratedEvents: 0,
        skippedEvents: 0,
      },
      pagination: {},
    },
  });
}

let posts: Array<Record<string, unknown>> = [];
let gets = 0;
/** While set, overview reads never answer: a reload that has not finished. */
let holdGets = false;

function installFetch(
  onPost: Handler,
  items: unknown[] = [],
  timezone = "Europe/Madrid",
) {
  posts = [];
  gets = 0;
  holdGets = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        posts.push(body);
        if (body.action === "ensureMigration") return json(200, { ok: true, data: {} });
        return onPost(url, init) ?? json(200, { ok: true, data: {} });
      }
      gets += 1;
      if (holdGets) return new Promise<Response>(() => {});
      return overview(items, timezone);
    }),
  );
}

beforeAll(async () => void (await prepareConversation()));
beforeAll(() => {
  // Madrid leaves summer time on Sunday 25 October 2026 (a 25-hour day).
  process.env.TZ = "Europe/Madrid";
  class NoopResizeObserver {
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  toastError.mockReset();
  vi.unstubAllGlobals();
  class NoopResizeObserver {
    observe() {}
    disconnect() {}
    unobserve() {}
  }
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
});

afterAll(() => {
  process.env.TZ = ORIGINAL_TZ;
});

describe("Calendar application", () => {
  it("shows an all-day stretch on every covered day, excluding its end day", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [{ ...workBlock(), kind: "personal_event", title: "Three-day trip", allDay: true, taskItemId: undefined, startAt: Date.parse("2026-09-29T00:00"), endAt: Date.parse("2026-10-02T00:00") }]);
    render(<CalendarApplication />);
    await waitFor(() => expect(screen.getAllByTitle("Three-day trip")).toHaveLength(3));
  });
  it("removes items absent from a fresh overview after an AI calendar change", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    const items = [workBlock(), { ...workBlock(), id: "event", kind: "personal_event", title: "French practice", taskItemId: undefined }];
    installFetch(() => undefined, items);
    render(<CalendarApplication />);
    await screen.findByTitle(blockTitled("French practice"));
    const loadsBefore = gets;
    items.pop();
    act(() => spectraBus.emit("calendar.changed", {}));
    await waitFor(() => expect(gets).toBeGreaterThan(loadsBefore));
    await waitFor(() => expect(screen.queryByTitle(blockTitled("French practice"))).toBeNull());
    expect(screen.getByTitle(blockTitled("Essay draft"))).toBeTruthy();
  });

  it("keeps bounded refresh pages resumable without bringing removed items back", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [workBlock()]);
    render(<CalendarApplication />);
    await screen.findByTitle(blockTitled("Essay draft"));
    let page = 0;
    vi.mocked(fetch).mockImplementation(async (input) => {
      // The range-free lists load apart from the week and aren't paged here.
      if (/[?&]cursor=__calendar_done__/.test(String(input))) return overview([]);
      // Long and undated items are read beside the range, each phase on its own.
      if (["wide", "unscheduled"].some((phase) => String(input).includes(`cursor=${calendarPhaseCursor(phase as "wide")}&`))) return overview([]);
      page += 1;
      const payload = await overview([{ ...workBlock(), id: `fresh-${page}`, title: `Fresh ${page}` }]).json();
      payload.data.pagination = { visible: page < 9 ? `page-${page + 1}` : null };
      return json(200, payload);
    });
    act(() => spectraBus.emit("calendar.changed", {}));
    await screen.findByRole("button", { name: "Show it" });
    expect(page).toBe(8);
    expect(screen.queryByTitle(blockTitled("Essay draft"))).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show it" }));
    await screen.findByTitle(blockTitled("Fresh 9"));
    expect(screen.getByTitle(blockTitled("Fresh 1"))).toBeTruthy();
    expect(screen.queryByTitle(blockTitled("Essay draft"))).toBeNull();
    expect(page).toBe(9);
  });

  it("labels the visible month's week rather than the days buffered to its left", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 30, 12, 0) });
    installFetch(() => undefined);
    const { container } = render(<CalendarApplication />);
    await waitFor(() => expect(container.querySelector(".spectra-calendar-week-caption")?.textContent).toBe("Oct"));
    fireEvent.click(screen.getByRole("button", { name: /^Next (week|day|month)/ }));
    await waitFor(() => expect(container.querySelector(".spectra-calendar-week-caption")?.textContent).toBe("Nov"));
  });

  it("opens on today alone on a phone, with the week's days to press and three days in place of a week", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 30, 8, 0) });
    const leave = asPhone();
    try {
      installFetch(() => undefined);
      const { container } = render(<CalendarApplication />);
      await waitFor(() => expect(container.querySelector(".cal-toolbar")?.getAttribute("data-view")).toBe("day"));
      expect(container.querySelector(".cal-view-menu")?.textContent).toBe("Day");
      expect(screen.getByRole("radio", { name: "3 days" })).toBeTruthy();
      expect(screen.queryByRole("radio", { name: "Week" })).toBeNull();
      const days = container.querySelector<HTMLElement>(".cal-strip")!;
      fireEvent.click(within(days).getByRole("button", { name: /Friday/ }));
      await waitFor(() => expect(within(days).getByRole("button", { name: /Friday/ }).getAttribute("aria-current")).toBe("date"));
    } finally {
      leave();
    }
  });

  it("shows three days, from today, where a week would run off a narrow page", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 30, 8, 0) });
    const width = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 480, bottom: 700, width: 480, height: 700, toJSON: () => ({}) });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    try {
      installFetch(() => undefined);
      const { container } = render(<CalendarApplication />);
      await waitFor(() => expect(container.querySelector(".cal-view-menu")?.textContent).toBe("3 days"));
      expect(container.querySelector(".cal-toolbar")?.getAttribute("data-view")).toBe("week");
      // The calendars keep their button: it is a computer's page, only a thin one.
      expect(screen.getByRole("button", { name: /calendars$/ })).toBeTruthy();
    } finally {
      width.mockRestore();
    }
  });

  it("shows each date once across the autumn daylight-saving change", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 21, 12, 0) });
    installFetch(() => undefined);
    const { container } = render(<CalendarApplication />);
    await waitFor(() => expect(gets).toBeGreaterThan(0));
    const heads = [
      ...container.querySelectorAll(".spectra-calendar-day-head strong"),
    ].map((node) => Number(node.textContent));
    // The grid spans Monday 12 October to Monday 2 November.
    expect(heads.slice(0, 20)).toEqual([
      12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
      30, 31,
    ]);
    expect(heads.at(-1)).toBe(2);
  });

  // The composer shows wall-clock times; after the last hour of the day it
  // offers tomorrow morning instead of a slot past midnight.
  it.each([
    ["2026-09-30T18:05:19", "19:00", "20:00"],
    ["2026-09-30T18:00:00", "19:00", "20:00"],
    ["2026-09-30T23:59:59", "9:00", "10:00"],
    ["2027-03-28T01:35:00", "2:00", "3:00"],
    ["2026-10-25T01:35:00", "2:00", "3:00"],
  ])("defaults to the next whole local hour at %s", async (now, start, end) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    installFetch(() => undefined);
    render(<CalendarApplication />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const dialog = screen.getByRole("dialog", { name: "Add to your calendar" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "From – to" }));
    expect((within(dialog).getByLabelText("Starts") as HTMLInputElement).value).toBe(start);
    expect((within(dialog).getByLabelText("Ends") as HTMLInputElement).value).toBe(end);
  });

  it("refreshes whole-hour defaults when the composer reopens", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 30, 18, 5) });
    installFetch(() => undefined);
    render(<CalendarApplication />);
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    vi.setSystemTime(new Date(2026, 8, 30, 19, 17));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    fireEvent.click(screen.getByRole("radio", { name: "From – to" }));
    expect((screen.getByLabelText("Starts") as HTMLInputElement).value).toBe("20:00");
    expect((screen.getByLabelText("Ends") as HTMLInputElement).value).toBe("21:00");
  });

  it("saves whole-hour defaults in the browser zone when Calendar reports UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 30, 18, 5, 19) });
    installFetch(() => undefined, [], "UTC");
    render(<CalendarApplication />);
    await waitFor(() => expect(gets).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    const dialog = screen.getByRole("dialog", { name: "Add to your calendar" });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Revision" } });
    fireEvent.click(within(dialog).getByRole("radio", { name: "From – to" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(posts.find((post) => post.action === "createPersonalItem")).toMatchObject({
      title: "Revision",
      startAt: Date.parse("2026-09-30T19:00"),
      endAt: Date.parse("2026-09-30T20:00"),
      timezone: "Europe/Madrid",
    }));
  });

  it("places events on the user's own clock even when Calendar reports UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    // A student without school data: every stored row says UTC, so the
    // overview reports UTC. 11:00 in Madrid is 09:00 UTC.
    installFetch(() => undefined, [
      {
        id: "event-1",
        kind: "personal_event",
        title: "Chemistry revision",
        startAt: Date.parse("2026-09-29T09:00:00Z"),
        endAt: Date.parse("2026-09-29T10:00:00Z"),
        allDay: false,
        timezone: "UTC",
        timePrecision: "exact",
        status: "active",
        sourceLocked: false,
        linkedWorkIds: [],
        revision: 1,
      },
    ], "UTC");
    render(<CalendarApplication />);
    const block = await screen.findByTitle(blockTitled("Chemistry revision"));
    expect(block.textContent).toMatch(/^11:00/);
    expect(block.style.top).toBe(`${11 * 60}px`);
  });

  it("restores the latest block after another tab changed it", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(
      () =>
        json(409, {
          ok: false,
          error: {
            code: "CALENDAR_GESTURE_CONFLICT",
            message: "Re-resolve the block before resizing it.",
            status: 409,
          },
        }),
      [workBlock()],
    );
    render(<CalendarApplication />);
    fireEvent.click(await screen.findByTitle(blockTitled("Essay draft")));
    const loadsBefore = gets;
    // The notice must not wait for the reload: a slow reload left the block
    // jumping back with no explanation.
    holdGets = true;
    fireEvent.click(screen.getByRole("button", { name: "30 minutes longer" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0]![0]).toMatch(/^Calendar changed/);
    expect(toastError.mock.calls[0]![1]).toMatchObject({
      id: "calendar-gesture-conflict",
    });
    await waitFor(() => expect(gets).toBeGreaterThan(loadsBefore));
  });

  it("keeps every block that shares a time slot clickable", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [
      {
        ...workBlock(),
        taskItemId: undefined,
        planArtifactId: "plan-1",
        planTaskId: "task-1",
        linkedWorkIds: ["plan-1"],
      },
      {
        ...workBlock(),
        id: "official-2",
        kind: "official_event",
        title: "Maths Unit 7 Test",
        taskItemId: undefined,
        sourceLocked: true,
      },
    ]);
    render(<CalendarApplication />);
    const block = await screen.findByTitle(blockTitled("Essay draft"));
    const official = screen.getByTitle(blockTitled("Maths Unit 7 Test"));
    expect(block.style.width).toBe("calc(50% - 8px)");
    expect(official.style.width).toBe("calc(50% - 8px)");
    expect(new Set([block.style.left, official.style.left]).size).toBe(2);
    fireEvent.contextMenu(block);
    expect(screen.getByLabelText("Essay draft details")).toBeTruthy();
    fireEvent.contextMenu(official);
    expect(screen.getByLabelText("Maths Unit 7 Test details")).toBeTruthy();
  });

  it("removes a personal event after confirmation", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(
      (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.action === "removePersonalItem")
          return json(200, { ok: true, data: { itemId: body.itemId } });
        return undefined;
      },
      [
        {
          ...workBlock(),
          id: "event-2",
          kind: "personal_event",
          title: "Dentist",
          taskItemId: undefined,
        },
      ],
    );
    render(<CalendarApplication />);
    // Pressing opens it as a task; its quick actions are a right-click away.
    fireEvent.contextMenu(await screen.findByTitle(blockTitled("Dentist")));
    fireEvent.click(screen.getByRole("button", { name: "Remove from Calendar" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove",
      }),
    );
    await waitFor(() =>
      expect(posts.some((post) => post.action === "removePersonalItem" && post.itemId === "event-2")).toBe(true),
    );
    await waitFor(() => expect(screen.queryByTitle(blockTitled("Dentist"))).toBeNull());
  });

  it("moves and lengthens a personal event, but never an official one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(
      (_url, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.action === "resizeWorkBlock")
          return json(200, {
            ok: true,
            data: { ...workBlock(), id: "event-3", kind: "personal_event", title: "Dentist", taskItemId: undefined, endAt: body.endAt, revision: 4 },
          });
        return undefined;
      },
      [
        { ...workBlock(), id: "event-3", kind: "personal_event", title: "Dentist", taskItemId: undefined },
        {
          ...workBlock(),
          id: "official-1",
          kind: "official_event",
          title: "Assembly",
          taskItemId: undefined,
          sourceLocked: true,
          startAt: Date.parse("2026-09-29T09:00:00Z"),
          endAt: Date.parse("2026-09-29T10:00:00Z"),
        },
      ],
    );
    render(<CalendarApplication />);
    const dentist = await screen.findByTitle(blockTitled("Dentist"));
    expect(dentist.getAttribute("draggable")).toBe("true");
    expect(screen.getByTitle(blockTitled("Assembly")).getAttribute("draggable")).not.toBe("true");

    fireEvent.contextMenu(dentist);
    fireEvent.click(screen.getByRole("button", { name: "30 minutes longer" }));
    await waitFor(() =>
      expect(
        posts.some(
          (post) =>
            post.action === "resizeWorkBlock" &&
            post.itemId === "event-3" &&
            post.endAt === Date.parse("2026-09-29T15:30:00Z"),
        ),
      ).toBe(true),
    );
  });

  it("saves the same time shown by a drag preview when grabbed below the top of an event", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [{ ...workBlock(), id: "event-drag", kind: "personal_event", title: "Dentist", taskItemId: undefined }]);
    render(<CalendarApplication />);
    const block = await screen.findByTitle(blockTitled("Dentist"));
    const column = block.parentElement!;
    const nextDay = column.nextElementSibling as HTMLElement;
    const rectangle = (top: number, height: number) => ({ top, height, left: 0, right: 100, bottom: top + height, width: 100, x: 0, y: top, toJSON: () => ({}) });
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue(rectangle(100, 60));
    vi.spyOn(nextDay, "getBoundingClientRect").mockReturnValue(rectangle(0, 1440));
    const drag = (type: string, element: HTMLElement, clientY: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clientY", { value: clientY });
      fireEvent(element, event);
    };
    drag("dragstart", block, 130);
    drag("dragover", nextDay, 570);
    expect(within(nextDay).getByText(/9:00.*10:00/)).toBeTruthy();
    drag("drop", nextDay, 570);
    await waitFor(() => expect(posts.find(post => post.action === "moveWorkBlock")).toMatchObject({
      itemId: "event-drag", startAt: new Date(2026, 8, 30, 9, 0).getTime(), endAt: new Date(2026, 8, 30, 10, 0).getTime(),
    }));
  });

  it("keeps a plan's scheduled block's own actions a right-click away", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [
      {
        ...workBlock(),
        taskItemId: undefined,
        planArtifactId: "plan-1",
        planTaskId: "task-1",
        linkedWorkIds: ["plan-1"],
      },
    ]);
    render(<CalendarApplication />);
    fireEvent.contextMenu(await screen.findByTitle(blockTitled("Essay draft")));
    expect(screen.getByRole("button", { name: "30 minutes longer" })).toBeTruthy();
  });

  it("does not offer removal for an official school record", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [
      {
        ...workBlock(),
        id: "class-1",
        kind: "official_event",
        title: "Maths HL",
        taskItemId: undefined,
        sourceLocked: true,
      },
    ]);
    render(<CalendarApplication />);
    fireEvent.click(await screen.findByTitle(blockTitled("Maths HL")));
    expect(screen.queryByRole("button", { name: "Remove from Calendar" })).toBeNull();
  });

  it("draws an event's notes as rich text with the shared renderer, never as markup", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [
      { ...workBlock(), notes: "<p>Bring the <strong>lab book</strong></p><ul><li><p>Room 4</p></li></ul>" },
    ]);
    render(<CalendarApplication />);
    fireEvent.click(await screen.findByTitle(blockTitled("Essay draft")));
    const details = screen.getByLabelText("Essay draft details");
    const prose = details.querySelector(".spectra-prose");
    expect(prose).toBeTruthy();
    expect(prose!.querySelector("strong")?.textContent).toBe("lab book");
    expect(prose!.querySelector("ul li")?.textContent).toBe("Room 4");
    expect(details.textContent).not.toContain("<p>");
  });

  it("draws Markdown notes the same way, and shows no Notes for an empty editor value", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [
      { ...workBlock(), notes: "Read **chapter 3** first" },
      { ...workBlock(), id: "block-empty", title: "Empty notes", taskItemId: "task-2", notes: "<p></p>", startAt: Date.parse("2026-09-29T09:00:00Z"), endAt: Date.parse("2026-09-29T10:00:00Z") },
    ]);
    render(<CalendarApplication />);
    fireEvent.click(await screen.findByTitle(blockTitled("Essay draft")));
    const details = screen.getByLabelText("Essay draft details");
    expect(details.querySelector(".spectra-prose strong")?.textContent).toBe("chapter 3");
    expect(details.textContent).not.toContain("**");
    fireEvent.click(await screen.findByTitle(blockTitled("Empty notes")));
    expect(within(screen.getByLabelText("Empty notes details")).queryByText("Notes")).toBeNull();
  });

  it("opens a task as the task itself beside the block, not a card or a page of its own", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 8, 29, 8, 0) });
    installFetch(() => undefined, [
      { ...workBlock(), kind: "task", taskItemId: undefined, planArtifactId: "plan-1", planTaskId: "task-1", linkedWorkIds: [] },
    ]);
    render(<CalendarApplication />);
    fireEvent.click(await screen.findByTitle(blockTitled("Essay draft")));
    expect(await screen.findByRole("status", { name: "Opening the task" })).toBeTruthy();
    expect(screen.queryByLabelText("Essay draft details")).toBeNull();
  });
});

function workBlock() {
  return {
    id: "block-1",
    kind: "scheduled_work_block",
    title: "Essay draft",
    startAt: Date.parse("2026-09-29T14:00:00Z"),
    endAt: Date.parse("2026-09-29T15:00:00Z"),
    allDay: false,
    timezone: "Europe/Madrid",
    timePrecision: "exact",
    status: "active",
    sourceLocked: false,
    taskItemId: "task-1",
    linkedWorkIds: [],
    revision: 3,
  };
}
