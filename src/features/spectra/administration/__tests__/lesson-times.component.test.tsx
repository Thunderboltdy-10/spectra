// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LessonTimesList } from "../lesson-times";

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

const field = (name: string) => screen.getByRole("combobox", { name }) as HTMLInputElement;
const pick = (name: string, time: string) => {
  fireEvent.click(field(name));
  fireEvent.click(screen.getByRole("option", { name: new RegExp(`^${time}`) }));
};

it("lists the timetable's own periods and saves a time as soon as both ends are chosen", async () => {
  const onSave = vi.fn().mockResolvedValue(true);
  render(<LessonTimesList timezone="Europe/Madrid" periods={[{ periodKey: "1", used: true }, { periodKey: "2", used: true }]} onSave={onSave} onRemove={vi.fn()} />);
  expect(screen.getByText("Period 1")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Add|Remove/ })).toBeNull();
  pick("Period 1 starts", "8:30");
  expect(onSave).not.toHaveBeenCalled();
  pick("Period 1 ends", "9:20");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ periodKey: "1", label: "Period 1", startMinutes: 510, endMinutes: 560, timezone: "Europe/Madrid", weekdays: [1, 2, 3, 4, 5] }));
});

it("keeps a period's own name, zone and weekdays, and doesn't save one that ends before it starts", async () => {
  const onSave = vi.fn().mockResolvedValue(true);
  const row = { periodKey: "0", used: true, id: "a", label: "Registration", startMinutes: 500, endMinutes: 510, timezone: "Europe/Paris", weekdays: [1, 2] };
  render(<LessonTimesList timezone="Europe/Madrid" periods={[row]} onSave={onSave} onRemove={vi.fn()} />);
  pick("Registration starts", "8:40");
  expect(screen.getByRole("status").textContent).toBe("Ends before it starts");
  expect(onSave).not.toHaveBeenCalled();
  pick("Registration ends", "8:50");
  await waitFor(() => expect(onSave).toHaveBeenCalledWith({ periodKey: "0", label: "Registration", startMinutes: 520, endMinutes: 530, timezone: "Europe/Paris", weekdays: [1, 2] }));
});

it("offers to remove only a period the timetable no longer has", () => {
  const onRemove = vi.fn().mockResolvedValue(true);
  render(<LessonTimesList timezone="Europe/Madrid" periods={[{ periodKey: "1", used: true, id: "a", startMinutes: 510, endMinutes: 560 }, { periodKey: "9", used: false, id: "b", startMinutes: 900, endMinutes: 950 }]} onSave={vi.fn()} onRemove={onRemove} />);
  expect(screen.queryByRole("button", { name: "Remove Period 1" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove Period 9" }));
  expect(onRemove).toHaveBeenCalledWith("b");
});
