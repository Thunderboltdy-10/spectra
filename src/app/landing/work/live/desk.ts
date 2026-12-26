import { fn, type ShowcaseWorld } from "@/features/spectra/showcase/showcase-provider";
import type { WorkUnitRead } from "@/features/spectra/work-units/work-unit-model";
import { DEADLINES, REVISION_BLOCKS, ZONE, schoolDay, type WireItem } from "../../world/school";
import { TODAY, dayAt } from "../../world/story";
import { StoryWorld } from "../../world/world";
import { SUBJECTS, type Subject, type SubjectId } from "../film/subjects";
import { storyOf, type Story, type WorkKey } from "./works";

/*
 * The student's own Spectra, as the app's components find it: the landing's
 * stand-in world, with this page's assignment in it for each subject.
 */

/** A Friday, five days away or a little more. */
const DUE_IN = (() => {
  for (let days = 5; ; days += 1) if (new Date(dayAt(days, 12)).getDay() === 5) return days;
})();
const DUE = dayAt(DUE_IN, 23, 59);
const pad = (value: number) => String(value).padStart(2, "0");
const isoDay = (at: number) => { const day = new Date(at); return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`; };

/** A day the way ManageBac writes it, so many days after the task is due. */
export const managebacDay = (after = 0) => {
  const day = new Date(dayAt(DUE_IN + after, 12));
  const month = day.toLocaleDateString("en-US", { month: "short" });
  return { short: `${month} ${day.getDate()}`, long: `${day.toLocaleDateString("en-US", { weekday: "long" })}, ${month} ${day.getDate()}` };
};

const ROLES: Record<WorkKey, WorkUnitRead["links"][number]["role"]> = { draft: "draft", brief: "criteria", source: "evidence", sheet: "evidence", board: "material", notes: "material" };
const ORDER: WorkKey[] = ["draft", "board", "sheet", "brief", "source", "notes"];

export const unitId = (id: SubjectId) => `unit-${id}`;

/** When the rest gets done: after lessons on the next three school days. */
const PLAN = (() => {
  const first = schoolDay(1);
  const second = schoolDay(first + 1);
  return [[first, 17, 0, 60], [second, 16, 30, 75], [schoolDay(second + 1), 17, 30, 45]] as const;
})();

const SESSION = {
  account: { accountId: "henry", email: "henry@school.example", emailVerified: true, name: "Henry", status: "active", platformOperator: false },
  memberships: [],
  catalog: { accountId: "henry", schoolId: "school", membershipId: "membership-henry" },
  bridgePaired: false,
};

export class Desk {
  readonly world = new StoryWorld();
  readonly stories: Record<SubjectId, Story>;
  private title = "";
  private later = false;
  private listeners = new Set<() => void>();
  private units = new Map<string, WorkUnitRead>();

  constructor(readonly narrow: boolean) {
    this.stories = Object.fromEntries(SUBJECTS.map((subject) => [subject.id, storyOf(subject, narrow)])) as Record<SubjectId, Story>;
    for (const story of Object.values(this.stories)) for (const work of Object.values(story.works)) this.world.file(work);
  }

  /** What the visitor calls their work. */
  rename(title: string) {
    if (title === this.title) return;
    this.title = title;
    this.tell();
  }

  /** The day after: what was next is done, and something else is. */
  carryOn(later: boolean) {
    if (later === this.later) return;
    this.later = later;
    this.tell();
  }

  private tell() {
    this.units.clear();
    for (const listener of [...this.listeners]) listener();
  }

  private unit(subject: Subject): WorkUnitRead {
    const id = unitId(subject.id);
    const known = this.units.get(id);
    if (known) return known;
    const { works } = this.stories[subject.id];
    const unit = {
      workUnitId: id,
      revision: 1,
      title: this.title || subject.work,
      goal: subject.task,
      cardMessage: "",
      told: false,
      criteria: [],
      decisions: [],
      openQuestions: [],
      next: this.later ? { text: subject.plan[2], why: "It is the last part.", artifactId: works.draft._id } : { text: subject.next.step, why: subject.next.why, artifactId: works.draft._id },
      options: this.later ? [{ text: `Answer what ${subject.agents.reader.name} said`, artifactId: works.draft._id }] : [{ text: subject.next.other, artifactId: works.board._id }],
      links: (this.narrow ? ORDER.slice(0, 3) : ORDER).map((key) => ({ artifactId: works[key]._id, title: works[key].title, type: works[key].blueprintKey, canEdit: true, updatedAt: works[key].updatedAt, role: ROLES[key] })),
      dueDay: isoDay(DUE),
      status: "active",
      fixture: false,
      notFor: [],
      createdAt: TODAY - 6 * 86_400_000,
      updatedAt: TODAY,
    } as unknown as WorkUnitRead;
    this.units.set(id, unit);
    return unit;
  }

  /** The assignment and the time for it, on the calendar. */
  calendarOf(subject: Subject): { due: WireItem; plan: WireItem[] } {
    const { classId: _class, ...block } = REVISION_BLOCKS[0]!;
    const item = (id: string, title: string, day: number, hour: number, minute: number, minutes: number): WireItem => {
      const startAt = dayAt(day, hour, minute);
      return { ...block, id, title, startAt, endAt: startAt + minutes * 60_000, timezone: ZONE };
    };
    const { classId: _other, ...deadline } = DEADLINES.sourceAnalysis;
    return {
      due: { ...deadline, id: `due-${subject.id}`, title: this.title || subject.work, startAt: DUE, endAt: DUE },
      plan: PLAN.map(([day, hour, minute, minutes], index) => item(`plan-${subject.id}-${index}`, subject.plan[index]!, day, hour, minute, minutes)),
    };
  }

  showcase(): ShowcaseWorld {
    const base = this.world.showcase();
    const find = (id: unknown) => SUBJECTS.find((subject) => unitId(subject.id) === id);
    return {
      ...base,
      queries: {
        ...base.queries,
        // Works are read once the app knows whose they are.
        [fn("identity", "session")]: () => SESSION,
        [fn("workUnits", "open")]: (args) => {
          const subject = find(args.workUnitId);
          return subject ? this.unit(subject) : null;
        },
        [fn("workUnits", "list")]: () => SUBJECTS.map((subject) => this.unit(subject)),
      },
      mutations: { ...base.mutations, [fn("semantic", "related")]: () => ({ results: [], mode: "keyword", cached: true, tookMs: 0 }) },
      subscribe: (listener) => {
        const stop = base.subscribe(listener);
        this.listeners.add(listener);
        return () => {
          stop();
          this.listeners.delete(listener);
        };
      },
    };
  }
}
