// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { finishOff, finishSeen, finishWaits, noticeFinished, useFinishes } from "../finish/finish-store";

type Unit = Parameters<typeof noticeFinished>[0][number];
const unit = (id: string, status: Unit["status"]) => ({ workUnitId: id, status }) as Unit;
const waiting = () => Object.keys(useFinishes.getState().pending);

beforeEach(() => {
  localStorage.clear();
  useFinishes.setState({ pending: {}, kept: {}, flights: {}, home: null });
});

describe("a finished work's ceremony", () => {
  it("never plays for what was already finished the first time a computer looks", () => {
    noticeFinished([unit("old", "completed"), unit("open", "active")]);
    expect(waiting()).toEqual([]);
  });

  it("waits for a work finished since, by anyone, and plays once", () => {
    noticeFinished([unit("ia", "active")]);
    noticeFinished([unit("ia", "completed")]);
    expect(waiting()).toEqual(["ia"]);
    finishSeen("ia");
    noticeFinished([unit("ia", "completed")]);
    expect(waiting()).toEqual([]);
    expect(useFinishes.getState().kept).toEqual({ ia: true });
  });

  it("plays again for a work that was started again and finished again", () => {
    noticeFinished([]);
    finishWaits("ia");
    finishSeen("ia");
    noticeFinished([unit("ia", "active")]);
    noticeFinished([unit("ia", "completed")]);
    expect(waiting()).toEqual(["ia"]);
  });

  it("is forgotten when the finish is taken back, even while it closes", () => {
    noticeFinished([]);
    finishWaits("ia");
    finishOff("ia");
    finishSeen("ia");
    expect(useFinishes.getState()).toMatchObject({ pending: {}, kept: {}, flights: {} });
  });
});
