import type { Id } from "../../../../../convex/_generated/dataModel";
import type { LayerWire, OutsideItemWire } from "../../../../../convex/calendarLayers";
import { fn } from "@/features/spectra/showcase/showcase-provider";
import type { ShowcaseMutation, ShowcaseQuery } from "@/features/spectra/showcase/showcase-client";
import { DEADLINES, ZONE, schoolDay } from "../../world/school";
import { dayAt } from "../../world/story";

/*
 * What a student keeps in Google or Microsoft: their own calendar and their
 * list of tasks. Both the program it lives in and Spectra are drawn from this
 * one place, so what is moved or ticked in one has moved in the other.
 */

export type Provider = "google" | "microsoft";
export type Event = { id: string; title: string; where?: string; startAt: number; endAt: number };
export type Task = { id: string; title: string; dueAt?: number; done: boolean };

const event = (id: string, title: string, day: number, [hour, minute]: [number, number], minutes: number, where?: string): Event => {
  const startAt = dayAt(day, hour, minute);
  return { id, title, where, startAt, endAt: startAt + minutes * 60_000 };
};
/** School days from tomorrow on, so nothing of this falls on a weekend that is not meant to. */
const NEXT = [1, 2, 3, 4].reduce<number[]>((days) => [...days, schoolDay((days.at(-1) ?? 0) + 1)], []);
export const EVENTS: Event[] = [
  event("guitar", "Guitar lesson", NEXT[0]!, [16, 0], 60),
  event("football", "Football training", NEXT[1]!, [17, 0], 90, "Pitch 2"),
  event("dentist", "Dentist", NEXT[2]!, [16, 0], 45),
  event("study", "Study with Leo", NEXT[3]!, [15, 45], 75, "Library"),
];
export const TASKS: Task[] = [
  { id: "yeast", title: "Buy yeast for the lab", dueAt: dayAt(1, 0), done: false },
  { id: "book", title: "Take the library book back", dueAt: dayAt(NEXT[1]!, 0), done: false },
  { id: "print", title: "Print the history sources", dueAt: dayAt(NEXT[2]!, 0), done: false },
  { id: "photo", title: "Choose a photo for the TOK exhibition", done: false },
];

const LAYER = { calendar: "cn-calendar", tasks: "cn-tasks" };
/** Each program's own name for the two, and the colour its calendar has. */
const NAMES: Record<Provider, { calendar: string; tasks: string; account: string; colour: string }> = {
  google: { calendar: "Personal", tasks: "My Tasks", account: "Google", colour: "blue" },
  microsoft: { calendar: "Calendar", tasks: "Tasks", account: "Outlook", colour: "blue" },
};

const row = (layerId: string, id: string, title: string, rest: Partial<OutsideItemWire>) =>
  ({ id: id as Id<"outsideItems">, layerId: layerId as Id<"calendarLayers">, kind: "calendar", providerId: id, title, allDay: false, timezone: ZONE, status: "confirmed", declined: false, ...rest }) as OutsideItemWire;

export class Outside {
  events: Event[];
  tasks: Task[];
  private listeners = new Set<() => void>();
  private seen = { events: [] as Event[], tasks: [] as Task[] };
  readonly layers: LayerWire[];

  constructor(
    readonly provider: Provider,
    { events = EVENTS, tasks = TASKS }: { events?: Event[]; tasks?: Task[] } = {},
  ) {
    this.events = events;
    this.tasks = tasks;
    const names = NAMES[provider];
    this.layers = (["calendar", "tasks"] as const).map(
      (kind) =>
        ({
          id: LAYER[kind],
          source: provider,
          kind,
          name: names[kind],
          colour: names.colour,
          writable: true,
          shown: true,
          primary: true,
          hideDuplicates: false,
          showDeclined: false,
          state: "active",
          itemCount: 4,
          checkedAt: dayAt(0, 8),
          school: false,
          connection: { id: "cn-account", provider, nickname: names.account, colour: names.colour, email: "you@example.com" },
        }) as unknown as LayerWire,
    );
  }

  on(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  private told() {
    for (const listener of [...this.listeners]) listener();
  }

  setEvents(next: Event[]) {
    this.events = next;
    this.told();
  }
  move(id: string, startAt: number) {
    this.setEvents(this.events.map((each) => (each.id === id ? { ...each, startAt, endAt: startAt + each.endAt - each.startAt } : each)));
  }
  setTasks(next: Task[]) {
    this.tasks = next;
    this.told();
  }
  tick(id: string, done: boolean) {
    this.setTasks(this.tasks.map((each) => (each.id === id ? { ...each, done } : each)));
  }

  readonly queries: Record<string, ShowcaseQuery> = {
    [fn("calendarLayers", "mine")]: () => ({ layers: this.layers, accounts: [], feed: null, hasSchool: true }),
    [fn("calendarLayers", "range")]: () => ({ items: this.events.map(({ id, title, where, startAt, endAt }) => row(LAYER.calendar, id, title, { startAt, endAt, location: where })), window: null }),
    [fn("calendarLayers", "tasks")]: () => this.tasks.map(({ id, title, dueAt, done }) => row(LAYER.tasks, id, title, { kind: "tasks" as never, allDay: true, dueAt, doneAt: done ? dayAt(0, 9) : undefined })),
    [fn("calendar", "taskList")]: () => SCHOOL_TASKS,
    [fn("assignments", "mine")]: () => [],
  };
  readonly mutations: Record<string, ShowcaseMutation> = {
    [fn("calendarLayers", "setTaskDone")]: ({ itemId, done }) => this.tick(String(itemId), Boolean(done)),
  };
}

/** What ManageBac has set, as the list of tasks reads it. */
const SCHOOL_TASKS = [DEADLINES.problemSet, DEADLINES.biologyTest, DEADLINES.essay].map((item) => ({
  ...item,
  kind: "task",
  dueAt: item.startAt,
  allDay: false,
  createdAt: dayAt(-3, 9),
}));
