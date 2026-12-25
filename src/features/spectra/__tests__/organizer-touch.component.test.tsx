// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOrganizerDrag } from "../organization/organizer-drag";

afterEach(cleanup);

function pressAndMove(pointerType: string) {
  const { result } = renderHook(() => useOrganizerDrag({ nodesById: new Map(), rowAt: () => null, onDrop: vi.fn() } as unknown as Parameters<typeof useOrganizerDrag>[0]));
  act(() => result.current.beginDrag({ button: 0, pointerType, clientX: 10, clientY: 10 } as unknown as React.PointerEvent, ["n1"], "Essay draft"));
  act(() => {
    const move = new MouseEvent("pointermove", { bubbles: true, clientX: 10, clientY: 90, buttons: 1 });
    window.dispatchEvent(move);
    document.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 10, clientY: 90, buttons: 1 }));
  });
  return result.current.drag;
}

describe("dragging in the Library", () => {
  it("starts with a mouse, and leaves a moving finger to scroll the list", () => {
    document.elementFromPoint = () => null;
    expect(pressAndMove("mouse")?.nodeIds).toEqual(["n1"]);
    expect(pressAndMove("touch")).toBeNull();
  });
});
