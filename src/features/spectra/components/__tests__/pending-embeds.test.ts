import { describe, expect, it, vi } from "vitest";

const command = vi.hoisted(() => vi.fn());
vi.mock("../../events", () => ({ spectraBus: { command } }));
import { embedInto, giveBackEmbeds, onPendingEmbeds, takePendingEmbeds } from "../pending-embeds";

describe("an embed on its way into another artifact", () => {
  it("opens the page it goes into and is taken once", () => {
    embedInto("host", [{ artifactId: "sheet" }]);
    expect(command).toHaveBeenCalledWith("work.open", { workId: "host", surface: "panel" });
    expect(takePendingEmbeds("host")).toEqual([{ artifactId: "sheet" }]);
    expect(takePendingEmbeds("host")).toEqual([]);
  });

  it("isn't lost when the page that took it starts again before it was in", () => {
    embedInto("host", [{ artifactId: "a" }, { artifactId: "b" }], false);
    const taken = takePendingEmbeds("host");
    let next: unknown;
    const stop = onPendingEmbeds((host) => { next = takePendingEmbeds(host); });
    giveBackEmbeds("host", taken.slice(1));
    stop();
    expect(next).toEqual([{ artifactId: "b" }]);
    giveBackEmbeds("host", []);
    expect(takePendingEmbeds("host")).toEqual([]);
  });
});
