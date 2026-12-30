import { describe, expect, it } from "vitest";

import { buildSpectraSandboxDocument } from "../embed/sandbox-protocol";

describe("Spectra sandbox document", () => {
  it("emits syntactically valid runtime scripts for browser previews", () => {
    const result = buildSpectraSandboxDocument({
      channel: "preview-test",
      title: "Preview test",
      files: [
        {
          path: "index.html",
          language: "html",
          source:
            "<main><style>.card{background:url('https://example.com/a.png')}</style></main>",
        },
      ],
    });

    expect(result.srcDoc).not.toBeNull();
    const scripts = Array.from(
      result.srcDoc!.matchAll(/<script>([\s\S]*?)<\/script>/g),
      (match) => match[1],
    );

    expect(scripts).toHaveLength(2);
    for (const script of scripts) {
      expect(() => new Function(script)).not.toThrow();
    }
  });

  it("tells a page measured out of sight to measure again once there is room", () => {
    const script = buildSpectraSandboxDocument({ channel: "room", title: "Room", files: [{ path: "index.html", language: "html", source: "<canvas></canvas>" }] }).srcDoc!;
    const body = script.slice(script.indexOf("const emptyDrawing"), script.indexOf("window.addEventListener('resize', () => { scheduleReport()"));
    let width = 0;
    let told = 0;
    const canvases: Array<{ width: number; clientWidth: number }> = [];
    const frames: Array<() => void> = [];
    const root = { get clientWidth() { return width; } };
    const tell = new Function("document", "window", "requestAnimationFrame", "Event", `${body}; return tellOnceThereIsRoom;`)(
      { documentElement: root, querySelectorAll: () => canvases }, { dispatchEvent: () => (told += 1) }, (frame: () => void) => frames.push(frame), class {},
    ) as (started?: boolean) => void;
    tell();
    tell();
    expect(frames).toHaveLength(1);
    frames.shift()!();
    expect(told).toBe(0);
    width = 528;
    frames.shift()!();
    expect(told).toBe(1);
    tell();
    expect(frames).toHaveLength(0);
    // Started with room, and nothing drawn at no size: it isn't told.
    tell(true);
    frames.shift()!();
    expect(told).toBe(1);
    canvases.push({ width: 0, clientWidth: 528 });
    tell(true);
    frames.shift()!();
    expect(told).toBe(2);
  });
});
