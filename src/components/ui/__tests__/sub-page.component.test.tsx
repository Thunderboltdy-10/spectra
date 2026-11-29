// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SubPage, slideDirection } from "../sub-page";

afterEach(cleanup);

/* 01-map.md, "Moving around": deeper or a later tab slides in from the right, back from the left. */
describe("the kit's sub-page", () => {
  it("goes deeper to a later tab or a lower folder, and back otherwise", () => {
    expect(slideDirection(undefined, { id: "a", order: 0 })).toBe("none");
    expect(slideDirection({ id: "a", order: 0 }, { id: "a", order: 0 })).toBe("none");
    expect(slideDirection({ id: "a", order: 0 }, { id: "b", order: 1 })).toBe("deeper");
    expect(slideDirection({ id: "b", order: 2 }, { id: "a", order: 1 })).toBe("back");
    // A folder beside the last one, at the same depth, still comes in from the right.
    expect(slideDirection({ id: "a", order: 2 }, { id: "b", order: 2 })).toBe("deeper");
  });

  it("slides only when the sub-page changes, never on the first draw", () => {
    const view = render(<SubPage group="test-tabs" id="passport" order={0}>Passport</SubPage>);
    const first = view.container.querySelector<HTMLElement>("[data-sub-page]")!;
    expect(first.dataset.slide).toBeUndefined();
    view.rerender(<SubPage group="test-tabs" id="account" order={2}>Account</SubPage>);
    expect(view.container.querySelector<HTMLElement>("[data-sub-page]")!.dataset.slide).toBe("deeper");
    view.rerender(<SubPage group="test-tabs" id="activity" order={1}>Activity</SubPage>);
    expect(view.container.querySelector<HTMLElement>("[data-sub-page]")!.dataset.slide).toBe("back");
  });
});
