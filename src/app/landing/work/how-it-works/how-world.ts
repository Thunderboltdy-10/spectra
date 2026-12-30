import type { ActorIdentity } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { fn, type ShowcaseWorld } from "@/features/spectra/showcase/showcase-provider";
import { ndjsonStream, type ShowcaseRequest } from "@/features/spectra/showcase/showcase-transport";
import type { Person } from "../../spectra/hands";
import { CLASS_KEYS, SOURCE_PACK, classOfFolder, folderOf, inClass, treeNode } from "../../world/classes";
import { CLASSES, WORKS, type ClassKey } from "../../world/works";
import { DAYS, ZONE } from "../../world/school";
import type { BriefSuggestion } from "@/features/spectra/today/daily-brief";
import type { WorkUnitRead } from "@/features/spectra/work-units/work-unit-model";
import { dayAt } from "../../world/story";
import { StoryWorld } from "../../world/world";
import type { Reply } from "../../world/replies";
import { answerOf } from "./agent-replies";
import { islandReply } from "./island-replies";
import { LAB_CRITERIA, LAB_DUE, LAB_METHOD, LAB_REPORT, linkOf, unitOf } from "./how-works";

/*
 * This page's stand-in Spectra: the landing's shared world, whose student has
 * no name here, with a library, an island and agents that answer.
 */

export const YOU: Person = { name: "You", colour: "#4f9fe6", hue: 4 };
export const LEO: ActorIdentity = { clientId: "how-leo", kind: "human", name: "Leo", accountId: "leo" };
export const SPECTRA: ActorIdentity = { clientId: "how-spectra", kind: "ai", name: "Spectra", accountId: "spectra" };

/** A work of the shared world told as this page's own student's, who has no name here. */
export function told(work: SpectraArtifact, words: [from: string, to: string][] = []): SpectraArtifact {
  let said = JSON.stringify(work);
  for (const [from, to] of [["Henry, from his notes", "Made from my notes"], ...words]) said = said.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1));
  return JSON.parse(said) as SpectraArtifact;
}

type Slides = { slides: Array<{ id: string; objects: Array<{ id: string; height: number }> }> };
/** Its presentation, with room for a second line under each of the four stages. */
export const PRESENTATION = told(WORKS.deck);
for (const slide of (PRESENTATION.content as Slides).slides) for (const object of slide.objects) if (object.id.startsWith("s3-yield")) object.height = 58;

type Role = WorkUnitRead["links"][number]["role"];
type UnitEdit = { kind: string; text?: string; day?: string; status?: WorkUnitRead["status"]; role?: Role; artifactId?: string; artifactIds?: string[]; links?: { artifactId: string; role?: Role }[] };

export class HowWorld extends StoryWorld {
  protected override viewer = "You";

  constructor() {
    super();
    this.comments = [];
    for (const [id, work] of this.works) this.works.set(id, told(work));
    for (const work of [LAB_METHOD, LAB_REPORT, LAB_CRITERIA]) this.works.set(work._id, work);
  }

  /** The assistants Spectra is connected to here, and those that told it what they know. */
  linked: { joined: string[]; brought: string[] } = { joined: [], brought: [] };
  link(next: { joined: string[]; brought: string[] }) {
    this.linked = next;
    this.emit({ type: "settings" });
  }

  /** What Home suggests, first to last. */
  brief: BriefSuggestion[] = [];
  suggest(next: (was: BriefSuggestion[]) => BriefSuggestion[]) {
    this.brief = next(this.brief);
    this.emit({ type: "settings" });
  }

  /** Changes a piece of work, as its own page does when something on it is written over. */
  editUnit(id: string, edits: UnitEdit[]) {
    this.units = this.units.map((unit) => (String(unit.workUnitId) === id ? edits.reduce((was, edit) => this.edited(was, edit), { ...unit, revision: unit.revision + 1 }) : unit));
    this.emit({ type: "settings" });
  }

  protected override replyTo(prompt: string): Reply {
    return islandReply(prompt);
  }

  /** The pieces of work in progress. */
  units: WorkUnitRead[] = [
    unitOf("unit-lab", "Yeast lab report", LAB_DUE, {
      goal: "A two page report on how temperature changes how fast yeast respires.",
      cardMessage: "The results are written.",
      told: true,
      next: { text: "Finish the conclusion with your numbers.", artifactId: LAB_REPORT._id } as WorkUnitRead["next"],
      options: [{ text: "Put the graph from your results in.", artifactId: WORKS.sheet._id }] as WorkUnitRead["options"],
      links: [linkOf(LAB_REPORT, "draft"), linkOf(LAB_CRITERIA, "criteria"), linkOf(WORKS.sheet, "evidence"), linkOf(LAB_METHOD, "evidence")],
    }),
    unitOf("unit-test", "Biology test", DAYS.biologyTest, {
      cardMessage: "You know 5 of the 8 cards.",
      told: true,
      next: { text: "Take the quiz.", artifactId: WORKS.quiz._id } as WorkUnitRead["next"],
      links: [linkOf(WORKS.notes, "draft"), linkOf(WORKS.cards, "practice"), linkOf(WORKS.quiz, "practice"), linkOf(WORKS.deck, "material")],
    }),
    unitOf("unit-ia", "History IA", 12, {
      cardMessage: "The first two sources are evaluated.",
      told: true,
      next: { text: "Give the second source a date.", artifactId: WORKS.ia._id } as WorkUnitRead["next"],
      links: [linkOf(WORKS.ia, "draft"), linkOf(SOURCE_PACK, "evidence")],
    }),
  ];

  private edited(unit: WorkUnitRead, edit: UnitEdit): WorkUnitRead {
    const { text } = edit;
    switch (edit.kind) {
      case "set_title":
        return { ...unit, title: text ?? unit.title };
      case "set_goal":
        return { ...unit, goal: text ?? unit.goal };
      case "set_card_message":
        return { ...unit, cardMessage: text ?? "" };
      case "set_next_step":
        return { ...unit, next: { ...unit.next, text: text ?? "" } as WorkUnitRead["next"] };
      case "choose_option": {
        const chosen = unit.options.find((option) => option.text === text);
        return chosen ? { ...unit, next: chosen, options: [...(unit.next ? [unit.next] : []), ...unit.options.filter((option) => option !== chosen)] } : unit;
      }
      case "set_due":
        return { ...unit, dueDay: edit.day };
      case "set_status":
        return { ...unit, status: edit.status ?? unit.status };
      case "set_role":
        return { ...unit, links: unit.links.map((link) => (String(link.artifactId) === edit.artifactId && edit.role ? { ...link, role: edit.role } : link)) };
      case "remove_links":
        return { ...unit, links: unit.links.filter((link) => !edit.artifactIds?.includes(String(link.artifactId))) };
      case "add_links":
        return { ...unit, links: [...unit.links, ...(edit.links ?? []).flatMap(({ artifactId, role }) => { const work = this.works.get(artifactId); return work ? [linkOf(work, role ?? "material")] : []; })] };
      default:
        return unit;
    }
  }

  /** The Library's top level: a workspace for each class. */
  get places(): TreeNode[] {
    return CLASS_KEYS.map((key) => ({
      nodeId: folderOf(key),
      parentId: null,
      kind: "workspace",
      name: CLASSES[key].title,
      sourceId: CLASSES[key].workspaceId,
      orderKey: key,
      pinned: false,
      isContainer: true,
      childCount: this.worksIn(key).length,
      createdAt: dayAt(-60, 9),
      updatedAt: dayAt(-1, 18),
      activityAt: Math.max(...this.worksIn(key).map((work) => work.updatedAt)),
      workspace: { workspaceId: CLASSES[key].workspaceId, title: CLASSES[key].title, status: "active", isClass: true },
    }));
  }

  private worksIn(key: ClassKey) {
    return [...this.works.values()].filter((work) => inClass(work, key));
  }

  private rowOf(work: SpectraArtifact, parentId: string, place: string): TreeNode {
    const node = treeNode(work, parentId);
    return {
      ...node,
      parentPath: [place],
      source: { ...node.source!, owned: work.ownership !== "shared", shared: work.ownership === "shared", ...(work._id === LAB_METHOD._id ? { nativeFormat: "docx" } : {}) },
    };
  }

  /** Every work with where it is, newest first; what a teacher shared is among them. */
  rows(): TreeNode[] {
    return CLASS_KEYS.flatMap((key) => this.worksIn(key).map((work) => this.rowOf(work, folderOf(key), CLASSES[key].title)))
      .concat(this.rowOf(SOURCE_PACK, folderOf("history"), CLASSES.history.title))
      .sort((a, b) => b.activityAt - a.activityAt);
  }

  workOf(node: TreeNode) {
    return node.sourceId === SOURCE_PACK._id ? SOURCE_PACK : (this.works.get(node.sourceId ?? "") ?? null);
  }

  tallies() {
    return Object.fromEntries(
      CLASS_KEYS.map((key) => {
        const kinds: Record<string, number> = {};
        for (const work of this.worksIn(key)) kinds[work.blueprintKey] = (kinds[work.blueprintKey] ?? 0) + 1;
        return [CLASSES[key].workspaceId, { artifacts: this.worksIn(key).length, tasks: 0, threads: 0, kinds }];
      }),
    );
  }
}

/** One object, so an account read again is the same account. */
const LAYERS = [{ scope: "account", values: { ai: { islandWake: "prism", openConversationAfterSend: true } }, updatedAt: 1 }];

/** The library opens once it knows whose it is. */
const SESSION = {
  account: { accountId: "henry", email: "you@school.example", emailVerified: true, name: "", status: "active", platformOperator: false },
  memberships: [],
  catalog: { accountId: "henry", schoolId: "school", membershipId: "membership-henry" },
  bridgePaired: false,
};

/** An agent's answer, written as it streams in the app. */
function answer(request: ShowcaseRequest) {
  const body = request.body ?? {};
  const history = (body.history ?? []) as { role: "user" | "assistant"; content: string }[];
  const output = answerOf(String(body.agentId ?? ""), String(body.prompt ?? ""), history);
  const pieces = output.split(/(?<=\s)/);
  const events = pieces.map((delta, index) => ({ wait: index ? 24 : 620, event: { type: "text", delta } }));
  return ndjsonStream(
    [...events, { wait: 60, event: { type: "done", run: { id: `run-${pieces.length}`, prompt: String(body.prompt ?? ""), target: "draft", output, createdAt: Date.now() } } }],
    request.signal,
  );
}

export function howShowcase(world: HowWorld): ShowcaseWorld {
  const base = world.showcase();
  const page = (nodes: TreeNode[]) => ({ page: nodes, isDone: true, continueCursor: "end" });
  return {
    ...base,
    queries: {
      ...base.queries,
      [fn("orgTree", "listChildren")]: (args) => {
        const key = classOfFolder(String(args.parentId ?? ""));
        if (!key || args.typeFilter) return page([]);
        return page(world.rows().filter((row) => row.parentId === folderOf(key) && row.sourceId !== SOURCE_PACK._id));
      },
      [fn("orgTree", "quickViewPage")]: () => page(world.rows()),
      [fn("orgTree", "workspaceTallies")]: () => world.tallies(),
      [fn("accountPreferences", "layers")]: () => LAYERS,
      [fn("identity", "session")]: () => SESSION,
      [fn("workUnits", "list")]: () => world.units,
      [fn("workUnits", "open")]: (args) => world.units.find((unit) => unit.workUnitId === args.workUnitId) ?? null,
      [fn("dailyBriefs", "today")]: (args) => (world.brief.length ? { state: "ready", day: args.day, recap: "", suggestions: world.brief } : null),
    },
    // A piece of work asks what else belongs in it; this one already has everything.
    mutations: {
      // Each work has one chat, which a suggestion is asked in.
      [fn("workChats", "open")]: ({ workUnitId }) => ({ threadId: `chat-${String(workUnitId)}`, title: world.units.find((unit) => unit.workUnitId === workUnitId)?.title ?? "" }),
      [fn("semantic", "related")]: () => ({ results: [], mode: "keyword", cached: false, tookMs: 0 }),
      [fn("workUnits", "update")]: (args) => {
        world.editUnit(String(args.workUnitId), args.edits as UnitEdit[]);
        return { status: "saved", changed: [] };
      },
      [fn("dailyBriefs", "mark")]: ({ index, doneId }) => world.suggest((was) => was.map((each, at) => (at === index ? { ...each, done: true, ...(doneId ? { doneId: String(doneId) } : {}) } : each))),
      [fn("spectraArtifacts", "create")]: ({ title, content }) => {
        const at = Number(new Date((content as { dueAt?: string | number }).dueAt ?? dayAt(1, 8, 30)));
        const id = `how-added-${String(title)}`;
        world.place({ id, kind: "reminder", title: String(title), startAt: at, endAt: at, timezone: ZONE, status: "active", sourceLocked: false, linkedWorkIds: [], revision: 1 });
        return { artifactId: id };
      },
    },
    route: (request) => {
      if (request.url.pathname === "/api/spectra" && request.body?.action === "hideRunTab") {
        world.putAway.add(String(request.body.runId ?? ""));
        return { ok: true };
      }
      if (request.url.pathname === "/api/spectra/administration") return { account: { name: "", accountId: "henry" }, membership: { role: "student", schoolName: "Your school" } };
      if (request.url.pathname === "/api/spectra/agents/bench") return answer(request);
      return base.route(request);
    },
  };
}
