// @vitest-environment jsdom
import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { steady } from "../steady";
import { useSpectraContextStore } from "@/stores/spectra-context-store";

it("draws again only for what it shows, and a press runs the newest handler", () => {
  const draws = vi.fn();
  const Part = steady(function Part({ name, onPress }: { name: string; onPress?: () => void }) {
    draws();
    return <button onClick={onPress}>{name}</button>;
  });
  const [first, second] = [vi.fn(), vi.fn()];
  const { rerender } = render(<Part name="Library" onPress={() => first()} />);
  rerender(<Part name="Library" onPress={() => second()} />);
  expect(draws).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button"));
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
  rerender(<Part name="Works" onPress={() => second()} />);
  expect(draws).toHaveBeenCalledTimes(2);
});

it("keeps what is open as it is when a loaded list says the same", () => {
  const store = useSpectraContextStore;
  const object = { type: "artifact", id: "a", label: "Lynx", workspaceId: undefined, source: "visible", capability: "tile" } as const;
  store.getState().setVisible([object]);
  store.getState().openObject({ ...object, presentation: "split" } as never);
  const told = vi.fn();
  const stop = store.subscribe(told);
  store.getState().setVisible([{ ...object }]);
  store.getState().reconcile([{ type: "artifact", id: "a", label: "Lynx" }]);
  store.getState().reconcile([{ type: "artifact", id: "a", label: "Lynx" }]);
  told.mockClear();
  const before = store.getState();
  store.getState().reconcile([{ type: "artifact", id: "a", label: "Lynx" }]);
  store.getState().setVisible([{ ...before.visible[0] }]);
  expect(told).not.toHaveBeenCalled();
  expect(store.getState()).toBe(before);
  store.getState().reconcile([{ type: "artifact", id: "a", label: "Lynxes" }]);
  expect(store.getState().openObjects[0].label).toBe("Lynxes");
  stop();
});
