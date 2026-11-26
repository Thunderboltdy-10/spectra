// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { useSpectraContextStore } from "@/stores/spectra-context-store";
import { carryWorkBeside, closeOnLeaving, noteHomeThread, showPage } from "../components/page-sides";

const work = (id: string, presentation: "split" | "tab") => ({ type: "artifact" as const, id, label: id, presentation });
const open = () => {
  const { openObjects, activeOpenObjectKey } = useSpectraContextStore.getState();
  return { ids: openObjects.map((row) => `${row.id}:${row.presentation}`), active: activeOpenObjectKey };
};
const store = () => useSpectraContextStore.getState();

beforeEach(() => {
  window.localStorage.clear();
  useSpectraContextStore.setState(useSpectraContextStore.getInitialState(), true);
  noteHomeThread(undefined);
  showPage("/library", "");
});

it("keeps what each page has open, and something closed stays closed", () => {
  store().openObject(work("notes", "split"));
  showPage("/calendar", "");
  expect(open()).toEqual({ ids: [], active: null });
  store().openObject(work("plan", "split"));
  showPage("/devices", "");
  expect(open().ids).toEqual([]);
  showPage("/calendar", "");
  expect(open()).toEqual({ ids: ["plan:split"], active: "artifact:plan" });
  store().closeObject("artifact", "plan");
  showPage("/library", "?artifactId=notes");
  expect(open()).toEqual({ ids: ["notes:split"], active: "artifact:notes" });
  showPage("/calendar", "");
  expect(open().ids).toEqual([]);
});

it("keeps a tab full screen in the Library, whatever opens it elsewhere", () => {
  store().openObject(work("essay", "tab"));
  showPage("/school/tasks", "");
  store().openObject(work("essay", "split"));
  showPage("/library", "?artifactId=essay");
  expect(open()).toEqual({ ids: ["essay:tab"], active: "artifact:essay" });
  showPage("/school", "");
  showPage("/library", "");
  expect(open()).toEqual({ ids: ["essay:tab"], active: null });
});

it("closes a work brought to its full view once back where it came from", () => {
  store().openObject(work("essay", "tab"));
  closeOnLeaving("essay");
  showPage("/calendar", "");
  showPage("/library", "");
  expect(open().ids).toEqual([]);
});

it("gives a thread on Home back its own work, and takes the work along when a thread grows", () => {
  showPage("/home", "?threadId=one");
  noteHomeThread("one");
  store().openObject(work("notes", "split"));
  showPage("/calendar", "");
  showPage("/home", "?threadId=two");
  expect(open().ids).toEqual([]);
  showPage("/calendar", "");
  store().openObject(work("plan", "split"));
  carryWorkBeside();
  showPage("/home", "?threadId=three");
  expect(open().ids).toContain("plan:split");
});
