import {
  SOURCE_CAPABILITIES,
  decideSyncEvent,
  safeSourceName,
  type Actor,
  type Decision,
  type FolderDecisions,
  type LinkKind,
  type QuestionId,
  type Side,
  type SourceKind,
  type SyncEvent,
} from "../sync-protocol";

/*
 * Two sides of one synced folder, each with its trash, in memory: the test
 * harness for 02's operation tables. A case does something on one side, the
 * protocol decides, and the world applies the decision through the same
 * effects an adapter would carry out. Afterwards the case reads both sides
 * and both trashes, and `lost()` says whether any content went missing.
 */

export type Thing = {
  name: string;
  /** "root" is inside the synced folder; "outside" is elsewhere in the Library or on the source. */
  parent: "root" | "sub" | "outside" | "other-folder" | "other-source";
  content: string;
  trashed: boolean;
};

type SideState = Map<string, Thing>;

export class SyncWorld {
  readonly spectra: SideState = new Map();
  readonly source: SideState = new Map();
  readonly lines: string[] = [];
  readonly offers: string[] = [];
  readonly needsYou: string[] = [];
  readonly onlyInSpectra = new Set<string>();
  readonly showUnderNew = new Set<string>();
  readonly unlinked = new Set<string>();
  /** Moved only in Spectra, still synced with the original. */
  readonly detached = new Set<string>();
  asked: QuestionId | undefined;
  lastDecision: Decision | undefined;
  /** Every content ever agreed or typed, per item: what must never be lost. */
  private readonly latest = new Map<string, string>();

  constructor(
    readonly sourceKind: SourceKind,
    readonly link: LinkKind,
    public decisions: FolderDecisions = {},
    readonly structure: "mirror-both" | "independent" = "mirror-both",
  ) {}

  /** One thing on both sides, agreed. */
  seed(id: string, name = "Essay.docx", content = "v1") {
    this.spectra.set(id, { name, parent: "root", content, trashed: false });
    if (this.link !== "copy") this.source.set(id, { name, parent: "root", content, trashed: false });
    this.latest.set(id, content);
    return this;
  }

  side(side: Side) {
    return side === "spectra" ? this.spectra : this.source;
  }

  /** The person (or someone) does something; the protocol answers; the world applies it. */
  act(id: string, event: SyncEvent, actor: Actor = "person") {
    const decision = decideSyncEvent(event, {
      source: this.sourceKind,
      link: this.link,
      decisions: this.decisions,
      actor: "from" in event && event.from === "source" ? "source" : actor,
      discovery: "auto",
      structure: this.structure,
    });
    this.lastDecision = decision;
    this.asked = decision.ask;
    // A question comes before the change: nothing moves until it is answered.
    if (decision.ask) return decision;
    this.applyOrigin(id, event);
    for (const effect of decision.effects) this.apply(id, effect, event);
    return decision;
  }

  private applyOrigin(id: string, event: SyncEvent) {
    const from: Side = "from" in event ? event.from : "spectra";
    const here = this.side(from);
    const thing = here.get(id);
    switch (event.op) {
      case "edit":
        if (thing) {
          thing.content = `${thing.content}+${from}`;
          this.latest.set(id, thing.content);
        }
        return;
      case "rename":
        if (thing) thing.name = event.name;
        return;
      case "move":
        if (thing) thing.parent = event.to === "inside" ? "sub" : event.to === "out" ? "outside" : event.to === "other-folder-same-source" ? "other-folder" : "other-source";
        return;
      case "move-in":
        this.spectra.set(id, { name: "Moved in", parent: "root", content: "in", trashed: false });
        this.latest.set(id, "in");
        return;
      case "new":
      case "duplicate":
        here.set(id, { name: event.op === "duplicate" ? "Essay (copy)" : "New", parent: "root", content: "new", trashed: false });
        this.latest.set(id, "new");
        return;
      case "delete":
        if (thing && from === "source") thing.trashed = true;
        return;
      case "restore":
        if (thing && from === "source") thing.trashed = false;
        return;
      default:
        return;
    }
  }

  private apply(id: string, effect: Decision["effects"][number], event: SyncEvent) {
    const there = this.side(effect.at);
    const fromSide: Side = "from" in event ? event.from : "spectra";
    const origin = this.side(fromSide).get(id);
    const thing = there.get(id);
    switch (effect.do) {
      case "write":
        if (thing && origin) thing.content = effect.merge ? `${thing.content}|${origin.content}` : origin.content;
        if (thing) this.latest.set(id, thing.content);
        return;
      case "keep-both-parts":
        this.lines.push("Edited in two places");
        return;
      case "keep-both-files":
        this.source.set(`${id}-spectra-2`, { name: "Essay (Spectra 2).docx", parent: "root", content: this.spectra.get(id)?.content ?? "", trashed: false });
        return;
      case "rename":
        if (thing && origin) thing.name = effect.safe ? safeSourceName(origin.name, this.sourceKind) : origin.name;
        return;
      case "move":
        if (thing && origin) thing.parent = origin.parent;
        return;
      case "create": {
        const made = origin;
        if (effect.name === "copy" && effect.at === "spectra" && thing) {
          this.spectra.set(`${id}-copy`, { ...thing, parent: "outside", trashed: false });
          return;
        }
        if (made) there.set(id, { ...made, name: effect.format === "spectra-file" ? `${made.name}.spectra` : made.name });
        return;
      }
      case "trash":
        if (thing) {
          thing.trashed = true;
          // A delete at the source never takes the content: Spectra's Trash keeps the newest.
          if (effect.withContent && effect.at === "spectra") thing.content = this.latest.get(id) ?? thing.content;
        }
        return;
      case "restore":
        if (thing) thing.trashed = false;
        else if (effect.fromSnapshot && this.spectra.get(id)) there.set(id, { ...this.spectra.get(id)!, trashed: false });
        if (effect.fromSnapshot && thing && this.spectra.get(id)) thing.content = this.spectra.get(id)!.content;
        return;
      case "unlink":
        this.unlinked.add(id);
        return;
      case "detach":
        this.detached.add(id);
        return;
      case "only-in-spectra":
        this.onlyInSpectra.add(id);
        return;
      case "show-under-new":
        this.showUnderNew.add(id);
        return;
      case "update-path":
        this.lines.push("path updated");
        return;
      case "match-back":
        this.lines.push("matched back");
        return;
      case "needs-you":
        this.needsYou.push(effect.kind);
        return;
      case "offer":
        this.offers.push(effect.offer);
        return;
      case "say":
        this.lines.push(effect.line);
        return;
    }
  }

  /** Ids whose newest content is on neither side, in or out of a trash. */
  lost() {
    const missing: string[] = [];
    for (const [id, content] of this.latest) {
      const kept = [this.spectra.get(id), this.source.get(id)].some((thing) => thing?.content.includes(content));
      if (!kept) missing.push(id);
    }
    return missing;
  }

  /** Every trashed thing still holds content: no delete is permanent. */
  trashesHoldContent() {
    return [...this.spectra.values(), ...this.source.values()].filter((thing) => thing.trashed).every((thing) => thing.content.length > 0);
  }
}

export const ADAPTERS = Object.keys(SOURCE_CAPABILITIES) as SourceKind[];
