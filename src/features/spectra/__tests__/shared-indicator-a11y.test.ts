import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SpectraWorkspace } from "../data/api";
import { WorkspacePeople } from "../pages/library-place";

/* An icon alone is invisible to a screen reader, so the bar's people button
   must say in words that the workspace is a shared one. */
describe("shared workspace indicator", () => {
  const drawn = (workspace: Partial<SpectraWorkspace>) =>
    renderToStaticMarkup(createElement(WorkspacePeople, { workspace: workspace as SpectraWorkspace, onShare: () => {} }));

  it("names a shared workspace, and how many people are in it", () => {
    expect(drawn({ isShared: true, sharedWithCount: 3 })).toContain('aria-label="Shared workspace, 3 people"');
    expect(drawn({ isShared: true })).toContain("<span>Shared</span>");
    expect(drawn({ isShared: false })).toContain('aria-label="People"');
  });
});
