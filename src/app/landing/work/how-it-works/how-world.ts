import type { ActorIdentity } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { fn, type ShowcaseWorld } from "@/features/spectra/showcase/showcase-provider";
import { ndjsonStream, type ShowcaseRequest } from "@/features/spectra/showcase/showcase-transport";
import type { Person } from "../../spectra/hands";
import { CLASS_KEYS, SOURCE_PACK, classOfFolder, folderOf, inClass, treeNode } from "../../world/classes";
import { CLASSES, type ClassKey } from "../../world/works";
import { dayAt } from "../../world/story";
import { StoryWorld } from "../../world/world";
import { answerOf } from "./agent-replies";

/*
 * This page's stand-in Spectra: the landing's shared world, whose student has
 * no name here, with the library to search and agents that answer.
 */

export const YOU: Person = { name: "You", colour: "#4f9fe6", hue: 4 };
export const LEO: ActorIdentity = { clientId: "how-leo", kind: "human", name: "Leo", accountId: "leo" };
export const SPECTRA: ActorIdentity = { clientId: "how-spectra", kind: "ai", name: "Spectra", accountId: "spectra" };

const text = (id: string, type: string, words: string, attrs?: Record<string, unknown>) => ({ id, type, text: words, ...(attrs ? { attrs } : {}) });

/** A Word file from the student's own laptop. */
const LAB_METHOD: SpectraArtifact = {
  _id: "how-lab-method",
  blueprintKey: "document",
  title: "Yeast lab method",
  content: {
    blocks: [
      text("m-title", "heading", "Yeast lab: method", { level: 1 }),
      text("m-a", "paragraph", "Mix 5 g of dried yeast with 100 ml of warm water and 2 g of sugar. Pour 20 ml into each of five tubes."),
      text("m-b", "paragraph", "Put a balloon over each tube and stand the tubes in water at 10, 20, 30, 40 and 50 °C for ten minutes."),
      text("m-c", "paragraph", "Measure how far round each balloon is. The bigger it is, the more carbon dioxide the yeast made."),
    ],
  },
  summary: "How we measured the carbon dioxide yeast makes at five temperatures.",
  tags: [],
  status: "active",
  createdAt: dayAt(-3, 11),
  updatedAt: dayAt(-3, 12),
  placements: [{ workspaceId: CLASSES.biology.workspaceId, workspaceTitle: CLASSES.biology.title, nodeId: "node-how-lab-method" }],
  placementStatus: "workspace",
  ownership: "owned",
  accessLevel: "modify",
  capabilities: ["read", "modify", "share", "delete", "use", "comment"],
};

/** A work of the shared world told as this page's own student's, who has no name here. */
export function told(work: SpectraArtifact, words: [from: string, to: string][] = []): SpectraArtifact {
  let said = JSON.stringify(work);
  for (const [from, to] of [["Henry, from his notes", "Made from my notes"], ...words]) said = said.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1));
  return JSON.parse(said) as SpectraArtifact;
}

export class HowWorld extends StoryWorld {
  constructor() {
    super();
    this.comments = [];
    for (const [id, work] of this.works) this.works.set(id, told(work));
    this.works.set(LAB_METHOD._id, LAB_METHOD);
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

  /** Finds words in the title, the summary or the work itself. */
  find(term: string): TreeNode[] {
    const words = term.toLowerCase().split(/\s+/).filter(Boolean);
    const said = (id: string | undefined) => {
      const work = id === SOURCE_PACK._id ? SOURCE_PACK : this.works.get(id ?? "");
      return work ? `${work.title} ${work.summary ?? ""} ${JSON.stringify(work.content)}`.toLowerCase() : "";
    };
    return this.rows().filter((row) => words.every((word) => said(row.sourceId).includes(word) || row.parentPath![0]!.toLowerCase().includes(word)));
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
      [fn("identity", "session")]: () => SESSION,
      [fn("dailyBriefs", "today")]: () => null,
    },
    route: (request) => {
      if (request.url.pathname === "/api/spectra/administration") return { account: { name: "", accountId: "henry" }, membership: { role: "student", schoolName: "Your school" } };
      if (request.url.pathname === "/api/spectra/agents/bench") return answer(request);
      return base.route(request);
    },
  };
}
