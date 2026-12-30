import { expect, it } from "vitest";
import { stillFrom } from "../stills";

const page = { data: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', width: 720, height: 480 };

it("takes the drawing a frame hands over", () => {
  expect(stillFrom(page)).toEqual({ still: { svg: page.data, width: 720, height: 480, plain: false } });
});

it("takes nothing else a page's own code could send in its place", () => {
  for (const other of [
    null,
    "<svg ></svg>",
    { ...page, data: { toString: () => page.data } },
    { ...page, data: "<html><script>1</script></html>" },
    { ...page, data: `<svg >${"a".repeat(3_500_000)}</svg>` },
    { ...page, width: Infinity },
    { ...page, height: 1e9 },
    { ...page, width: 0 },
    { ...page, height: "480" },
  ])
    expect(stillFrom(other)).toEqual({ failed: "Its picture couldn't be taken." });
});
