import { describe, expect, it } from "vitest";
import { nativePictureUrl } from "../onenote-media";
import { isDefaultView, openingView } from "../view";

describe("openingView", () => {
  it("opens an empty page at the origin", () => {
    expect(openingView(undefined, { width: 800, height: 600 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("starts at the top of the content, centred, without enlarging it", () => {
    const view = openingView({ left: 200, top: 900, right: 500, bottom: 2000 }, { width: 1000, height: 600 });
    expect(view.zoom).toBe(1);
    expect(view.y).toBe(900 - 48);
    expect(view.x).toBe(200 - (1000 - 300) / 2);
  });

  it("shrinks a wide page to fit its width, down to a readable floor", () => {
    const wide = openingView({ left: 0, top: 0, right: 1808, bottom: 900 }, { width: 1000, height: 600 });
    expect(wide.zoom).toBe(0.5);
    expect(wide.x).toBe(-96);
    expect(openingView({ left: 0, top: 0, right: 20_000, bottom: 10 }, { width: 900, height: 600 }).zoom).toBe(0.35);
  });

  it("shows a whole diagram on a phone instead of cutting its right side", () => {
    const view = openingView({ left: 0, top: 0, right: 1110, bottom: 480 }, { width: 390, height: 740 });
    expect(view.x).toBeLessThanOrEqual(0);
    expect(view.x + 390 / view.zoom).toBeGreaterThanOrEqual(1110);
  });

  it("knows a view nobody chose", () => {
    expect(isDefaultView({ x: 0, y: 0, zoom: 1 })).toBe(true);
    expect(isDefaultView({ x: 0, y: 10, zoom: 1 })).toBe(false);
  });
});

it("lets a OneNote thumbnail request a picture before its hash is known", () => {
  const pictureUrl = nativePictureUrl("board");
  const provenance = { source: "onenote", sourceId: "0123456789abcdef" };
  expect(pictureUrl({ type: "image", content: {}, provenance })).toBe(
    "/api/spectra/lenses/onenote/media?artifactId=board&object=0123456789abcdef",
  );
  const sha = "a".repeat(64);
  expect(pictureUrl({ type: "image", content: { nativeBlob: sha }, provenance })).toContain(`&sha=${sha}`);
  expect(pictureUrl({ type: "image", content: {}, provenance: { ...provenance, sourceId: "local-path" } })).toBeUndefined();
});
