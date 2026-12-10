import { describe, expect, it } from "vitest";
import { DEVICE_ADD_LIMIT, deviceFiles } from "../organization/file-drop";

describe("files added from a device", () => {
  it("leave out hidden files and count what is past the limit", () => {
    const files = [{ name: ".DS_Store" }, ...Array.from({ length: DEVICE_ADD_LIMIT + 5 }, (_, index) => ({ name: `f${index}.pdf` }))];
    const { kept, left } = deviceFiles(files);
    expect(kept).toHaveLength(DEVICE_ADD_LIMIT);
    expect(left).toBe(5);
    expect(deviceFiles([{ name: "a.pdf" }]).left).toBe(0);
  });
});
