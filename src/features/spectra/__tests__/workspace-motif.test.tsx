// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WORKSPACE_MOTIFS } from "../../../../shared/workspace-motifs";
import { Engraving, WorkspaceMotif } from "../organization/workspace-motif";

const drawn = (id: string, name: string) => render(<WorkspaceMotif id={id} name={name} />).container.innerHTML;

describe("what is engraved on a workspace", () => {
  it("is the one it was given, else what its name says", () => {
    expect(drawn("one", "Maths")).toBe(drawn("two", "Mathematics"));
    expect(render(<WorkspaceMotif id="one" name="Maths" motif="music" />).container.innerHTML).toBe(drawn("two", "Music"));
    // One this build doesn't know is as if none was chosen.
    expect(render(<WorkspaceMotif id="one" name="Maths" motif="dragons" />).container.innerHTML).toBe(drawn("two", "Maths"));
  });

  it("draws every engraving, and a rosette that stays the same for the same workspace", () => {
    for (const { key } of WORKSPACE_MOTIFS) expect(render(<Engraving motif={key} seed="one" />).container.innerHTML).not.toMatch(/NaN|undefined|Infinity/);
    expect(drawn("one", "Mum")).toBe(drawn("one", "Mum"));
    expect(drawn("one", "Mum")).not.toBe(drawn("three", "Mum"));
  });
});
