// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withoutHubDuplicates } from "@/features/spectra/devices/sections/computer-parts";
import { NeedsYouLine, NeedsYouSection, actionHref, needsYouCountWords, type NeedsYouItem } from "../needs-you";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

const entry = (index: number, over: Partial<NeedsYouItem> = {}): NeedsYouItem => ({
  id: `n${index}`,
  kind: "failed_write",
  title: `Couldn't send "Essay ${index}" to Notion`,
  detail: "Your edit is kept in Spectra. Open it to try again.",
  workId: `w${index}`,
  actions: [{ label: "Open", to: "work" }],
  updatedAt: index,
  ...over,
});

describe("Needs you", () => {
  it("shows three, then See all", () => {
    const list = { entries: [1, 2, 3, 4].map((index) => entry(index)), count: 4, more: false };
    const { getAllByRole, getByRole } = render(<NeedsYouSection list={list} onSeeAll={() => {}} />);
    expect(getAllByRole("listitem")).toHaveLength(3);
    expect(getByRole("button", { name: "See all 4" })).toBeTruthy();
  });

  it("gives every entry the button that settles it", () => {
    const { getByRole } = render(<NeedsYouSection list={{ entries: [entry(1)], count: 1, more: false }} />);
    expect(getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/library/w1");
    expect(actionHref({ label: "Reconnect", to: "connections" }, {})).toBe("/connections");
  });

  it("is one line on Home, and nothing when nothing is open", () => {
    const { container, rerender, getByText } = render(<NeedsYouLine list={{ entries: [], count: 0, more: false }} />);
    expect(container.innerHTML).toBe("");
    rerender(<NeedsYouLine list={{ entries: [entry(1)], count: 2, more: false }} />);
    expect(getByText("2 things need you")).toBeTruthy();
    expect(needsYouCountWords({ count: 1, more: false })).toBe("1 thing needs you");
    expect(needsYouCountWords({ count: 50, more: true })).toBe("50+ things need you");
  });

  it("shows a clash the Devices hub already shows only once", () => {
    const clash = entry(1, { kind: "clash", title: '"Essay.docx" was edited in both places' });
    const kept = withoutHubDuplicates([clash, entry(2)], [{ title: "Essay.docx" } as never]);
    expect(kept.map((item) => item.id)).toEqual(["n2"]);
  });
});
