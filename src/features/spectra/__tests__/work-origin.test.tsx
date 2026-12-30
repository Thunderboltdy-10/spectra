// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SpectraArtifact } from "../data/api";
import type { ListedWork } from "../threads/work-list";
import { WorkOrigin } from "../components/work-origin";
import { useOpenWork } from "../work-units/open-work";

let works: ListedWork[] | null = null;
vi.mock("../threads/work-list", () => ({ useListedWorks: () => works }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: async () => null }) }));
vi.mock("@/features/spectra/hooks/use-spectra-router", () => ({ useSpectraRouter: () => ({ push: vi.fn() }) }));

const unit = (id: string, title: string, done = false): ListedWork => ({ id, title, done, workedAt: 1, artifactIds: ["essay"] });
const essay = { _id: "essay", ownership: "shared", owner: { name: "Ana" }, placements: [] } as unknown as SpectraArtifact;

beforeEach(() => {
  works = null;
  useOpenWork.setState({ front: null, from: {}, asked: null });
});
afterEach(cleanup);

it("names the work in progress it is in, and opens that work with the artifact beside it", () => {
  works = [unit("old", "Finished work", true), unit("ia", "Economics IA"), unit("rev", "Revision")];
  render(<WorkOrigin work={essay} />);
  fireEvent.click(screen.getByRole("button", { name: "Economics IA" }));
  expect(useOpenWork.getState().asked).toEqual({ id: "ia", how: { beside: "essay" } });
  expect(screen.getByText("and 1 more").title).toBe("Revision");
});

it("prefers the work it was opened from", () => {
  works = [unit("ia", "Economics IA"), unit("rev", "Revision")];
  useOpenWork.setState({ from: { essay: "rev" } });
  render(<WorkOrigin work={essay} />);
  expect(screen.getByRole("button", { name: "Revision" })).toBeTruthy();
});

it("says where it is kept once its work is finished", () => {
  works = [unit("ia", "Economics IA", true)];
  render(<WorkOrigin work={essay} />);
  expect(screen.getByText("Shared with you by Ana")).toBeTruthy();
});
