// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpectraThread } from "../../data/api";

const getSpectraThreadMessages = vi.hoisted(() => vi.fn());
vi.mock("../../data/api", async (original) => ({ ...(await original<typeof import("../../data/api")>()), getSpectraThreadMessages }));
vi.mock("../../components/conversation-part", () => ({ SpectraRichContent: ({ content }: { content: string }) => <p>{content}</p> }));

import { previewSeat, ThreadPreview } from "../thread-preview";

const thread = (id: string, at = 1): SpectraThread => ({ _id: id, title: "Biology IA", origin: "chat", status: "active", createdAt: at, updatedAt: at });

describe("where the sheet fits", () => {
  it("stands on the right when there is room for all of it", () => {
    expect(previewSeat({ left: 740, right: 1180 }, 1920)).toEqual({ side: "right", width: 420 });
  });
  it("narrows on the right rather than cover the sidebar", () => {
    expect(previewSeat({ left: 612, right: 1052 }, 1440)).toEqual({ side: "right", width: 364 });
  });
  it("goes to the left when the right has too little", () => {
    expect(previewSeat({ left: 482, right: 922 }, 1180)).toEqual({ side: "left", width: 420 });
  });
  it("narrows before it gives up, and stays away on a phone", () => {
    expect(previewSeat({ left: 330, right: 770 }, 1100)).toEqual({ side: "right", width: 306 });
    expect(previewSeat({ left: 16, right: 374 }, 390)).toBeNull();
  });
});

describe("the sheet", () => {
  beforeEach(() => getSpectraThreadMessages.mockReset());
  afterEach(cleanup);

  it("says so for a work nothing was said in, without asking for a thread", () => {
    render(<ThreadPreview thread={thread("")} />);
    expect(screen.getByText("Nothing said in this thread yet.")).toBeTruthy();
    expect(getSpectraThreadMessages).not.toHaveBeenCalled();
  });
  it("reads a thread again once it moved on, and not before", async () => {
    getSpectraThreadMessages.mockResolvedValueOnce({ messages: [{ role: "assistant", content: "First answer" }] });
    const view = render(<ThreadPreview thread={thread("t1", 1)} />);
    await screen.findByText("First answer");
    view.unmount();
    const again = render(<ThreadPreview thread={thread("t1", 1)} />);
    expect(screen.getByText("First answer")).toBeTruthy();
    expect(getSpectraThreadMessages).toHaveBeenCalledTimes(1);
    getSpectraThreadMessages.mockResolvedValueOnce({ messages: [{ role: "assistant", content: "Second answer" }] });
    again.rerender(<ThreadPreview thread={thread("t1", 2)} />);
    await screen.findByText("Second answer");
  });
  it("says when it couldn't be read", async () => {
    getSpectraThreadMessages.mockRejectedValueOnce(new Error("offline"));
    render(<ThreadPreview thread={thread("t2")} />);
    expect(await screen.findByText("This thread couldn't be read just now.")).toBeTruthy();
  });
});
