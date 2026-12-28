// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LAST_ANSWER_PREFIX, useLastAnswer } from "../data/use-last-answer";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

const shown = <T,>(key: string | null, live: T | undefined) => renderHook((props: { live: T | undefined }) => useLastAnswer(key, props.live), { initialProps: { live } });

it("stands in with the last answer until the live one is here", () => {
  shown("works", ["Essay"]).unmount();
  const next = shown<string[]>("works", undefined);
  expect(next.result.current).toEqual(["Essay"]);
  next.rerender({ live: ["Essay", "Lab"] });
  expect(next.result.current).toEqual(["Essay", "Lab"]);
});

it("keeps none as an answer, and nothing without a key", () => {
  shown<string | null>("brief", "Today").unmount();
  const none = shown<string | null>("brief", null);
  expect(none.result.current).toBeNull();
  none.unmount();
  expect(shown<string | null>("brief", undefined).result.current).toBeNull();
  shown(null, "secret").unmount();
  expect(JSON.stringify({ ...window.localStorage })).not.toContain("secret");
});

it("gives nothing for a kept answer it can't read", () => {
  window.localStorage.setItem(`${LAST_ANSWER_PREFIX}broken`, "{");
  expect(shown("broken", undefined).result.current).toBeUndefined();
});
