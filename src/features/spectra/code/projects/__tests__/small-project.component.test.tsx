// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const read = vi.fn();
let away: string | null = null;
vi.mock("../../../data/api", () => ({ getSpectraArtifactForDeepLink: (...input: unknown[]) => read(...input) }));
vi.mock("../../../bridge/device-work-away", () => ({ useDeviceWorkAway: () => away }));
vi.mock("../../../components/artifact-studio-part", () => ({ ArtifactStudio: ({ artifact }: { artifact: { content: string } }) => <p>{artifact.content}</p> }));

import { SmallProject } from "../small-project";

const project = (content: string, more = {}) => ({ artifact: { _id: "a", storageHome: "device", content, ...more } });

beforeEach(() => { vi.useFakeTimers(); read.mockReset(); away = null; });
afterEach(() => vi.useRealTimers());

it("never shows the empty page that stands in for files the computer didn't give, and asks again", async () => {
  read.mockResolvedValueOnce(project("starter", { bodyUnread: true })).mockResolvedValueOnce(project("starter", { bodyUnread: true })).mockResolvedValue(project("pendulum"));
  render(<SmallProject artifactId="a" home="app" onClose={() => undefined} />);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.queryByText("starter")).toBeNull();
  for (let second = 0; second < 5; second += 1) await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByText("pendulum")).toBeTruthy();
  const asked = read.mock.calls.length;
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(read.mock.calls.length).toBe(asked);
});
