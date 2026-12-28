// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { lapPath } from "../island-light";
import { useIslandExchange, useProvideIslandEngine, useQuietIslandEngine, type IslandEngine } from "../engine";

afterEach(cleanup);

const lent = (content: string, status = "streaming", run = vi.fn()) =>
  ({ engine: { run, submitting: true, liveExchange: { id: "1", runId: "r", threadId: "t", status, content } } }) as unknown as IslandEngine;

it("draws the island again for a new state, not for each word, and always asks the engine as it is now", () => {
  const drawn = { quiet: 0, words: [] as string[], other: 0 };
  let engine: IslandEngine["engine"] | undefined;
  const Lender = ({ value }: { value: IslandEngine }) => (useProvideIslandEngine(value), null);
  const Quiet = () => ((engine = useQuietIslandEngine()?.engine), (drawn.quiet += 1), null);
  const Words = () => (drawn.words.push(useIslandExchange((live) => live.threadId === "t")?.content ?? ""), null);
  const Other = () => (useIslandExchange((live) => live.threadId === "elsewhere"), (drawn.other += 1), null);
  const readers = <><Quiet /><Words /><Other /></>;
  const view = render(<><Lender value={lent("A")} />{readers}</>);
  const before = { ...drawn };
  act(() => view.rerender(<><Lender value={lent("A b")} />{readers}</>));
  const latest = vi.fn();
  act(() => view.rerender(<><Lender value={lent("A b c", "streaming", latest)} />{readers}</>));
  expect(drawn.quiet).toBe(before.quiet);
  expect(drawn.other).toBe(before.other);
  expect(drawn.words.at(-1)).toBe("A b c");
  void engine!.run("Hello", []);
  expect(latest).toHaveBeenCalledWith("Hello", []);
  act(() => view.rerender(<><Lender value={lent("A b c", "waiting")} />{readers}</>));
  expect(drawn.quiet).toBe(before.quiet + 1);
});

it("walks the lap once round the edge, from the middle of the left side", () => {
  const path = lapPath(680, 58, 16);
  expect(path[0]).toEqual({ x: 0, y: 29, offset: 0 });
  expect(path.at(-1)).toMatchObject({ x: 0, y: 29, offset: 1 });
  expect(path.every((point, index) => !index || point.offset >= path[index - 1].offset)).toBe(true);
  expect(Math.max(...path.map((point) => point.x))).toBeCloseTo(680);
});
