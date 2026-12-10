import { describe, expect, it } from "vitest";
import { arriving } from "../device-card";
import type { FolderView } from "../devices-model";

const done: FolderView = { id: "f", name: "Essay.pdf", path: "Essay.pdf", kind: "file", tone: "ok", label: "Up to date", paused: false, actionable: true };

describe("a file done on the computer", () => {
  it("is on its way until Spectra has it, then up to date", () => {
    expect(arriving(done, undefined)).toMatchObject({ tone: "busy", label: "On its way" });
    expect(arriving(done, { nodeId: "n" } as never)).toBe(done);
    expect(arriving({ ...done, paused: true }, undefined).label).toBe("Up to date");
    expect(arriving({ ...done, tone: "attention", label: "Needs attention" }, undefined).label).toBe("Needs attention");
  });
});
