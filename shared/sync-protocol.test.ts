import { describe, expect, it } from "vitest";
import { ADAPTERS, SyncWorld } from "./__tests__/sync-world";
import {
  LOCKED_REST_MS,
  LOCKED_RETRY_MS,
  LOCKED_TRIES_PER_FILE,
  SOURCE_CAPABILITIES,
  UNLOCKED_WRITE_WITHIN_MS,
  answerFromStored,
  applySettings,
  choiceForAccess,
  decideRootEvent,
  formatAtSource,
  heldBatchTitle,
  intakeFor,
  isCaseOnlyRename,
  isFlapping,
  isOfficeLockFile,
  lockedRetryAt,
  massChangeHeld,
  namesClash,
  pathTooLong,
  policyForChoice,
  safeSourceName,
  settingsFromPolicy,
  storedDecision,
  writerStops,
  type SourceKind,
} from "./sync-protocol";

/*
 * Every row of 02's operation tables, once per adapter and per direction.
 * Each case checks both sides, both trashes and that no content was lost.
 */

const OTHER_SOURCE_LABEL: Record<SourceKind, string> = { computer: "Ana's laptop", drive: "Drive", onedrive: "OneDrive", notion: "Notion" };

describe.each(ADAPTERS)("inside a synced folder on %s", (source) => {
  const world = (decisions = {}) => new SyncWorld(source, "synced-folder", decisions).seed("a");

  it("edit in Spectra is written to the source; edit at the source comes in", () => {
    const fromSpectra = world();
    fromSpectra.act("a", { op: "edit", from: "spectra" });
    expect(fromSpectra.source.get("a")!.content).toBe("v1+spectra");
    const fromSource = world();
    fromSource.act("a", { op: "edit", from: "source", otherSide: "other-parts" });
    expect(fromSource.spectra.get("a")!.content).toContain("v1+source");
    expect(fromSource.lost()).toEqual([]);
  });

  it.each(["spectra", "source"] as const)("an edit on both sides at once (%s last): the source keeps its version, Spectra keeps its own beside it", (from) => {
    const w = world();
    w.act("a", { op: "edit", from, otherSide: "same-parts" });
    expect(w.needsYou).toContain("clash");
    expect(w.lines).toContain("Edited in two places");
    expect(w.lost()).toEqual([]);
  });

  it("parts that can't be matched keep both files at the source", () => {
    const w = world();
    w.act("a", { op: "edit", from: "source", otherSide: "unmatchable" });
    expect([...w.source.values()].map((thing) => thing.name)).toContain("Essay (Spectra 2).docx");
  });

  it("rename travels both ways; the source wins a same-moment clash and Spectra offers its own for 7 days", () => {
    const w = world();
    w.act("a", { op: "rename", from: "spectra", name: "Essay: final?.docx" });
    expect(w.source.get("a")!.name).toBe(safeSourceName("Essay: final?.docx", source));
    expect(w.spectra.get("a")!.name).toBe("Essay: final?.docx");
    const clash = world();
    clash.act("a", { op: "rename", from: "source", name: "Essay final.docx", otherSideRenamed: true });
    expect(clash.spectra.get("a")!.name).toBe("Essay final.docx");
    expect(clash.offers).toContain("use-source-name");
    expect(clash.lastDecision!.effects).toContainEqual(expect.objectContaining({ offer: "use-source-name", days: 7 }));
  });

  it.each(["spectra", "source"] as const)("a move inside the synced folder (from %s) moves on the other side", (from) => {
    const w = world();
    w.act("a", { op: "move", from, to: "inside" });
    expect(w.spectra.get("a")!.parent).toBe("sub");
    expect(w.source.get("a")!.parent).toBe("sub");
    if (from === "spectra" && SOURCE_CAPABILITIES[source].moves === "within-api") expect(w.lastDecision!.fallback).toBe("move-stays-in-spectra");
  });

  it("moving out asks the first time, then trashes at the source and keeps Spectra's", () => {
    const w = world();
    expect(w.act("a", { op: "move", from: "spectra", to: "out" }).ask).toBe("move-out");
    expect(w.source.get("a")!.trashed).toBe(false);
    w.decisions = { moveOut: "move" };
    w.act("a", { op: "move", from: "spectra", to: "out" });
    expect(w.source.get("a")!.trashed).toBe(true);
    expect(w.spectra.get("a")!.trashed).toBe(false);
    expect(w.unlinked.has("a")).toBe(true);
    expect(w.trashesHoldContent()).toBe(true);
    const kept = world({ moveOut: "keep-synced" });
    kept.act("a", { op: "move", from: "spectra", to: "out" });
    expect(kept.source.get("a")).toMatchObject({ trashed: false, parent: "root" });
    expect(kept.detached.has("a")).toBe(true);
    kept.act("a", { op: "edit", from: "spectra" });
    expect(kept.source.get("a")!.content).toBe("v1+spectra");
    const copy = world({ moveOut: "copy" });
    copy.act("a", { op: "move", from: "spectra", to: "out" });
    expect(copy.source.get("a")!.trashed).toBe(false);
    expect(copy.spectra.has("a-copy")).toBe(true);
  });

  it("moved out at the source: Spectra's goes to its Trash with its content, and offers a copy", () => {
    const w = world();
    w.act("a", { op: "move", from: "source", to: "out" });
    expect(w.spectra.get("a")!.trashed).toBe(true);
    expect(w.spectra.get("a")!.content).toBe("v1");
    expect(w.lines).toContain("moved-out");
    expect(w.offers).toContain("keep-a-copy");
  });

  it("reorganised only in Spectra: moves never reach the source, content and names still do", () => {
    const w = new SyncWorld(source, "synced-folder", {}, "independent").seed("a");
    expect(w.act("a", { op: "move", from: "spectra", to: "inside" }).effects).toEqual([]);
    expect(w.source.get("a")!.parent).toBe("root");
    w.act("a", { op: "move", from: "spectra", to: "out" });
    expect(w.asked).toBeUndefined();
    expect(w.detached.has("a")).toBe(true);
    expect(w.source.get("a")!.trashed).toBe(false);
    w.act("a", { op: "rename", from: "spectra", name: "Lab.docx" });
    expect(w.source.get("a")!.name).toBe("Lab.docx");
    w.act("a", { op: "move", from: "source", to: "inside" });
    expect(w.spectra.get("a")!.parent).toBe("outside");
    expect(w.lines).toContain("path updated");
    w.act("a", { op: "new", from: "source", kind: "document" });
    expect(w.lost()).toEqual([]);
  });

  it("a move into another synced folder on the same source keeps the same artifact", () => {
    const w = world();
    w.act("a", { op: "move", from: "spectra", to: "other-folder-same-source" });
    expect(w.source.get("a")!.parent).toBe("other-folder");
    const back = world();
    back.act("a", { op: "move", from: "source", to: "other-folder-same-source" });
    expect(back.spectra.get("a")!.parent).toBe("other-folder");
  });

  it("a move to a different source asks (copy first); at the source it is matched back by content", () => {
    expect(world().act("a", { op: "move", from: "spectra", to: "other-source" }).ask).toBe("move-to-other-source");
    const w = world();
    w.act("a", { op: "move", from: "source", to: "other-source" });
    expect(w.lines).toContain("matched back");
    expect(w.lost()).toEqual([]);
  });

  it("moving in asks the first time, then puts it at the source in its format", () => {
    const w = world();
    expect(w.act("b", { op: "move-in", kind: "flashcards" }).ask).toBe("move-in");
    w.decisions = { moveIn: "put" };
    w.act("b", { op: "move-in", kind: "flashcards" });
    if (source === "notion") expect(w.source.has("b")).toBe(true);
    else expect(w.source.get("b")!.name).toMatch(/\.spectra$/);
    const keep = world({ moveIn: "keep" });
    keep.act("b", { op: "move-in", kind: "document" });
    expect(keep.onlyInSpectra.has("b")).toBe(true);
    expect(keep.source.has("b")).toBe(false);
  });

  it("a file moved in or made where the source can't hold it stays only in Spectra", () => {
    const w = world({ moveIn: "put" });
    w.act("b", { op: "move-in", kind: "file" });
    expect(w.onlyInSpectra.has("b")).toBe(!SOURCE_CAPABILITIES[source].holdsFiles);
    const made = world();
    made.act("c", { op: "new", from: "spectra", kind: "file" });
    expect(made.source.has("c")).toBe(SOURCE_CAPABILITIES[source].holdsFiles);
  });

  it("new and duplicate travel both ways", () => {
    const w = world();
    w.act("b", { op: "new", from: "spectra", kind: "document" });
    expect(w.source.has("b")).toBe(true);
    w.act("c", { op: "new", from: "source", kind: "document" });
    expect(w.spectra.has("c")).toBe(true);
    w.act("d", { op: "duplicate", from: "spectra", kind: "document" });
    expect(w.source.get("d")!.name).toContain("(copy)");
    expect(w.lost()).toEqual([]);
  });

  it("Also show in never touches the source", () => {
    const w = world();
    expect(w.act("a", { op: "also-show-in" }).effects).toEqual([]);
  });

  it("delete in Spectra asks the first time; then both trashes, never permanent", () => {
    const w = world();
    expect(w.act("a", { op: "delete", from: "spectra" }).ask).toBe("delete");
    expect(w.spectra.get("a")!.trashed).toBe(false);
    w.decisions = { delete: "both" };
    w.act("a", { op: "delete", from: "spectra" });
    expect(w.spectra.get("a")!.trashed).toBe(true);
    expect(w.source.get("a")!.trashed).toBe(true);
    expect(w.trashesHoldContent()).toBe(true);
    expect(w.lost()).toEqual([]);
    const only = world({ delete: "spectra-only" });
    only.act("a", { op: "delete", from: "spectra" });
    expect(only.source.get("a")!.trashed).toBe(false);
    expect(only.spectra.get("a")!.trashed).toBe(true);
    expect(world({ delete: "ask" }).act("a", { op: "delete", from: "spectra" }).ask).toBe("delete");
  });

  it("a drive with no trash asks every time", () => {
    expect(world({ delete: "both" }).act("a", { op: "delete", from: "spectra", noTrash: true }).ask).toBe("no-trash");
  });

  it("deleted at the source: Spectra's Trash with its newest content, no question", () => {
    const w = world();
    w.act("a", { op: "edit", from: "spectra" });
    w.act("a", { op: "delete", from: "source" });
    expect(w.asked).toBeUndefined();
    expect(w.spectra.get("a")!.trashed).toBe(true);
    expect(w.spectra.get("a")!.content).toBe("v1+spectra");
    expect(w.lines).toContain("deleted-at-source");
    expect(w.lost()).toEqual([]);
  });

  it("restore travels both ways and is matched to the trashed artifact", () => {
    const w = world({ delete: "both" });
    w.act("a", { op: "delete", from: "spectra" });
    w.act("a", { op: "restore", from: "spectra", inSourceTrash: true });
    expect(w.spectra.get("a")!.trashed).toBe(false);
    expect(w.source.get("a")!.trashed).toBe(false);
    const emptied = world({ delete: "both" });
    emptied.act("a", { op: "delete", from: "spectra" });
    emptied.source.delete("a");
    emptied.act("a", { op: "restore", from: "spectra", inSourceTrash: false });
    expect(emptied.source.get("a")!.trashed).toBe(false);
    const back = world();
    back.act("a", { op: "delete", from: "source" });
    back.act("a", { op: "restore", from: "source" });
    expect(back.lines).toContain("matched back");
    expect(back.spectra.get("a")!.trashed).toBe(false);
  });

  it.each(["spectra", "source"] as const)("an edit beats a delete (deleted on %s)", (from) => {
    const w = world({ delete: "both" });
    w.act("a", { op: "delete", from, editedOnOtherSideSince: true });
    expect(w.spectra.get("a")!.trashed).toBe(false);
    expect(w.source.get("a")!.trashed).toBe(false);
    expect(w.lines).toContain("kept-because-edited");
  });

  it("another person's delete or move out waits for the owner", () => {
    const w = world({ delete: "both", moveOut: "move" });
    w.act("a", { op: "delete", from: "spectra" }, "other-person");
    expect(w.source.get("a")!.trashed).toBe(false);
    expect(w.needsYou).toContain("other-person");
    const moved = world({ moveOut: "move" });
    moved.act("a", { op: "move", from: "spectra", to: "out" }, "other-person");
    expect(moved.source.get("a")!.trashed).toBe(false);
  });

  it("formats at the source follow 02's table", () => {
    const expected: Record<SourceKind, [string, string, string]> = {
      computer: ["docx", "spectra-file", "as-is"],
      onedrive: ["docx", "spectra-file", "as-is"],
      drive: ["google-doc", "spectra-file", "as-is"],
      notion: ["notion-page", "link-page", "only-in-spectra"],
    };
    expect([formatAtSource(source, "document"), formatAtSource(source, "quiz"), formatAtSource(source, "file")]).toEqual(expected[source]);
    expect(formatAtSource(source, "email")).toBe("never");
  });

  it("says where in plain words", () => {
    expect(heldBatchTitle(OTHER_SOURCE_LABEL[source], 143, "School")).toBe(`${OTHER_SOURCE_LABEL[source]} removed 143 files from School`);
  });
});

describe.each(ADAPTERS)("a single synced file on %s", (source) => {
  const world = () => new SyncWorld(source, "file").seed("a");

  it("edits and renames travel both ways", () => {
    const w = world();
    w.act("a", { op: "edit", from: "spectra" });
    w.act("a", { op: "rename", from: "spectra", name: "Lab.docx" });
    expect(w.source.get("a")).toMatchObject({ content: "v1+spectra", name: "Lab.docx" });
    w.act("a", { op: "rename", from: "source", name: "Lab 2.docx" });
    expect(w.spectra.get("a")!.name).toBe("Lab 2.docx");
  });

  it("moving it in the Library never moves the original; a move at the source only updates the path", () => {
    const w = world();
    expect(w.act("a", { op: "move", from: "spectra", to: "out" }).effects).toEqual([]);
    expect(w.source.get("a")!.parent).toBe("root");
    w.act("a", { op: "move", from: "source", to: "out" });
    expect(w.spectra.get("a")!.trashed).toBe(false);
    expect(w.lines).toContain("path updated");
  });

  it("delete in Spectra removes it only from Spectra and offers the source's trash", () => {
    const w = world();
    w.act("a", { op: "delete", from: "spectra" });
    expect(w.source.get("a")!.trashed).toBe(false);
    expect(w.spectra.get("a")!.trashed).toBe(true);
    expect(w.offers).toContain("also-trash-at-source");
  });

  it("deleted at the source: Spectra's Trash with its content", () => {
    const w = world();
    w.act("a", { op: "delete", from: "source" });
    expect(w.spectra.get("a")).toMatchObject({ trashed: true, content: "v1" });
    expect(w.lost()).toEqual([]);
  });

  it("restoring asks to restore at the source too; gone for good it stays a copy", () => {
    const w = world();
    w.act("a", { op: "delete", from: "source" });
    expect(w.act("a", { op: "restore", from: "spectra", inSourceTrash: true }).ask).toBe("restore-at-source");
    const gone = world();
    gone.act("a", { op: "delete", from: "source" });
    gone.act("a", { op: "restore", from: "spectra", goneForGood: true });
    expect(gone.unlinked.has("a")).toBe(true);
  });
});

describe.each(ADAPTERS)("a read-only synced file and a copy on %s", (source) => {
  it("read-only: nothing from Spectra reaches the source; the source's changes come in", () => {
    const w = new SyncWorld(source, "read-only-file").seed("a");
    expect(w.act("a", { op: "edit", from: "spectra" }).effects).toEqual([]);
    expect(w.act("a", { op: "rename", from: "spectra", name: "x" }).effects).toEqual([]);
    w.act("a", { op: "edit", from: "source" });
    expect(w.spectra.get("a")!.content).toBe("v1+source");
    w.act("a", { op: "delete", from: "source" });
    expect(w.spectra.get("a")!.trashed).toBe(true);
  });

  it("a copy never hears from the source; its delete goes to Spectra's Trash", () => {
    const w = new SyncWorld(source, "copy").seed("a");
    expect(w.act("a", { op: "edit", from: "source" }).effects).toEqual([]);
    w.act("a", { op: "delete", from: "spectra" });
    expect(w.spectra.get("a")!.trashed).toBe(true);
    expect(w.trashesHoldContent()).toBe(true);
  });
});

describe("the synced folder itself", () => {
  it("follows 02's table", () => {
    expect(decideRootEvent({ op: "rename", from: "spectra" })).toEqual({ do: "rename-at-source" });
    expect(decideRootEvent({ op: "rename", from: "source" })).toEqual({ do: "follow-source-name" });
    expect(decideRootEvent({ op: "rename", from: "source", renamedInSpectra: true })).toEqual({ do: "keep-spectra-name" });
    expect(decideRootEvent({ op: "move-in-library" })).toEqual({ do: "nothing" });
    expect(decideRootEvent({ op: "move-into-synced-folder" })).toEqual({ do: "refuse", line: "already-synced" });
    expect(decideRootEvent({ op: "missing" })).toEqual({ do: "needs-you", kind: "missing_folder" });
    expect(decideRootEvent({ op: "delete" })).toEqual({ do: "ask", recommended: "remove-from-spectra" });
    expect(decideRootEvent({ op: "stop" })).toEqual({ do: "ask", recommended: "keep-everything" });
    expect(decideRootEvent({ op: "pause" })).toEqual({ do: "wait" });
    expect(decideRootEvent({ op: "access-lost", days: 3 })).toEqual({ do: "needs-you", kind: "reconnect" });
    expect(decideRootEvent({ op: "access-lost", days: 30 })).toEqual({ do: "become-copies" });
  });
});

describe("Sync and Copy onto the engine", () => {
  it("stores 02's mapping in full", () => {
    expect(policyForChoice("sync-folder")).toMatchObject({ preset: "both", contentDirection: "bidirectional", discovery: "auto", structure: "mirror-both", timing: "continuous", protectedOriginal: false, cloudContent: "full" });
    expect(policyForChoice("sync-computer-only")).toMatchObject({ preset: "device", discovery: "auto", structure: "mirror-both", cloudContent: "metadata-only" });
    expect(policyForChoice("sync-file")).toMatchObject({ preset: "both", discovery: "explicit", structure: "independent" });
    expect(policyForChoice("sync-read-only-folder")).toMatchObject({ preset: "linked", contentDirection: "local-to-spectra", structure: "mirror-from-disk", protectedOriginal: true });
    expect(policyForChoice("sync-read-only-file")).toMatchObject({ preset: "linked", discovery: "explicit", structure: "independent", protectedOriginal: true });
    expect(policyForChoice("copy-from-computer")).toMatchObject({ preset: "spectra", contentDirection: "manual" });
  });

  it("brings PDFs and images into new folders, still leaving videos out", () => {
    const { excludeGlobs } = policyForChoice("sync-folder");
    expect(excludeGlobs).not.toContain("*.pdf");
    expect(excludeGlobs).not.toContain("*.png");
    expect(excludeGlobs).toContain("*.mp4");
  });

  it("read-only follows the source's permission", () => {
    expect(choiceForAccess("sync-folder", false)).toBe("sync-read-only-folder");
    expect(choiceForAccess("sync-read-only-file", true)).toBe("sync-file");
  });

  it("each Sync settings answer overwrites one field", () => {
    const stored = policyForChoice("sync-folder");
    const manual = applySettings(stored, { when: "only-sync-now" });
    expect(manual).toEqual({ ...stored, timing: "manual" });
    expect(settingsFromPolicy(manual, "both")).toEqual({ when: "only-sync-now", newFiles: "add", onDelete: "both", kept: "computer-and-spectra", moves: "at-source-too" });
    expect(applySettings(stored, { moves: "only-in-spectra" }).structure).toBe("independent");
    expect(applySettings(stored, { newFiles: "show-under-new" }).discovery).toBe("ask");
    expect(applySettings(stored, { kept: "computer-only" }).cloudContent).toBe("metadata-only");
  });

  it("stores first-time answers with their operation and reads them back", () => {
    for (const [operation, answer] of [["delete", "both"], ["delete", "spectra-only"], ["delete", "ask"], ["move-out", "keep-synced"], ["move-out", "move"], ["move-out", "copy"], ["move-in", "put"], ["move-in", "keep"]] as const) {
      const row = storedDecision(operation, answer);
      expect(row.operation).toBe(operation);
      expect(answerFromStored(operation, row)).toBe(answer);
    }
  });
});

describe("the mass-change guard", () => {
  const items = (count: number) => Array.from({ length: count }, () => ({ count: 1, kind: "delete" as const }));

  it("holds more than 20, or at least 5 that are over a tenth of the folder", () => {
    expect(massChangeHeld(items(21), 10_000, "source")).toBe(true);
    expect(massChangeHeld(items(20), 10_000, "source")).toBe(false);
    expect(massChangeHeld(items(5), 40, "source")).toBe(true);
    expect(massChangeHeld(items(4), 10, "source")).toBe(false);
    expect(massChangeHeld(items(5), 60, "source")).toBe(false);
  });

  it("counts a folder with everything inside it, and unreadable rewrites like deletes", () => {
    expect(massChangeHeld([{ count: 143, kind: "delete" }], 500, "source")).toBe(true);
    expect(massChangeHeld(Array.from({ length: 21 }, () => ({ count: 1, kind: "unreadable" as const })), 10_000, "source")).toBe(true);
  });

  it("never holds what the person confirmed with its count; holds the AI, agents, others and catch-ups", () => {
    expect(massChangeHeld(items(143), 200, "person")).toBe(false);
    for (const actor of ["ai", "other-person", "catch-up"] as const) expect(massChangeHeld(items(143), 200, actor)).toBe(true);
  });
});

describe("names", () => {
  it("makes Windows names safe on computers and OneDrive, and keeps others as they are", () => {
    expect(safeSourceName('Plan: A/B "v2"?. ', "computer")).toBe("Plan A B v2");
    expect(safeSourceName("CON", "onedrive")).toBe("CON (Spectra)");
    expect(safeSourceName("Plan: A?", "drive")).toBe("Plan: A?");
    expect(safeSourceName("a/b", "notion")).toBe("a b");
    expect(safeSourceName("???", "computer")).toBe("Untitled");
  });

  it("treats a capital-letters-only change as a rename and knows which sources can tell names apart", () => {
    expect(isCaseOnlyRename("essay.docx", "Essay.docx")).toBe(true);
    expect(namesClash("Essay", "essay", "computer")).toBe(true);
    expect(namesClash("Essay", "essay", "drive")).toBe(false);
    expect(pathTooLong("C:/" + "a".repeat(300), "computer")).toBe(true);
    expect(pathTooLong("a".repeat(300), "drive")).toBe(false);
  });
});

describe("what comes in", () => {
  it("brings documents, PDFs and images, skips the rest with a reason", () => {
    expect(intakeFor({ name: "Essay.docx", kind: "file", bytes: 10 })).toEqual({ comesIn: true, as: "office" });
    expect(intakeFor({ name: "Scan.pdf", kind: "file" })).toEqual({ comesIn: true, as: "pdf" });
    expect(intakeFor({ name: "Photo.HEIC", kind: "file" })).toEqual({ comesIn: true, as: "image" });
    expect(intakeFor({ name: "Clip.mp4", kind: "file" })).toEqual({ comesIn: false, reason: "video" });
    expect(intakeFor({ name: "Clip.mp4", kind: "file" }, ["video"])).toEqual({ comesIn: true, as: "file" });
    expect(intakeFor({ name: "Big.docx", kind: "file", bytes: 101 * 1024 * 1024 })).toEqual({ comesIn: false, reason: "too-large" });
    expect(intakeFor({ name: "Shortcut", kind: "file", link: true })).toEqual({ comesIn: false, reason: "link" });
    expect(intakeFor({ name: "Tasks", kind: "page", database: true })).toEqual({ comesIn: false, reason: "database" });
    expect(intakeFor({ name: "notes.txt", kind: "file" })).toEqual({ comesIn: true, as: "file" });
  });

  it("never brings in Office's lock files", () => {
    for (const name of ["~$Essay.docx", "School/~$Lab.xlsx", ".~lock.Essay.docx#", "~WRL0001.tmp"]) expect(isOfficeLockFile(name)).toBe(true);
    expect(isOfficeLockFile("Essay.docx")).toBe(false);
    expect(intakeFor({ name: "~$Essay.docx", kind: "file" })).toEqual({ comesIn: false, reason: "office-lock" });
  });
});

describe("budgets and breakers", () => {
  it("pauses a link that flips more than 10 times in 10 minutes with nobody typing", () => {
    const now = 1_000_000;
    const times = Array.from({ length: 11 }, (_, index) => now - index * 30_000);
    expect(isFlapping(times, now, false)).toBe(true);
    expect(isFlapping(times, now, true)).toBe(false);
    expect(isFlapping(times.slice(0, 10), now, false)).toBe(false);
  });

  it("stops a writer after three failures", () => {
    expect(writerStops(2)).toBe(false);
    expect(writerStops(3)).toBe(true);
  });
});

describe("a file Office has open", () => {
  it("backs off, stays bounded per file, and leaves the unlock to wake the write", () => {
    const gaps: number[] = [];
    let at = 0;
    for (let attempt = 0; at < 24 * 60 * 60_000; attempt++) {
      const next = lockedRetryAt(at, attempt);
      gaps.push(next - at);
      at = next;
    }
    expect(gaps[0]).toBe(LOCKED_RETRY_MS[0]);
    expect(gaps.slice(0, LOCKED_TRIES_PER_FILE).every((gap, index) => index === 0 || gap >= gaps[index - 1])).toBe(true);
    expect(gaps.at(-1)).toBe(LOCKED_REST_MS);
    // One locked save used to make 514 tries in a day; now under twenty.
    expect(gaps.length).toBeLessThan(20);
    expect(UNLOCKED_WRITE_WITHIN_MS).toBeLessThanOrEqual(60_000);
  });
});
