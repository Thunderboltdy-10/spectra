import { afterEach, expect, it } from "vitest";
import { spectraBus } from "../../events";
import { fullInWork, openFromWork, useOpenWork } from "../open-work";

afterEach(() => useOpenWork.setState({ front: null, asked: null, from: {} }));

it("opens in the panel any artifact opens in, and in the work only once it is made full screen", () => {
  const beside: string[] = [];
  const stop = spectraBus.handle("work.open", ({ workId }) => void beside.push(workId));
  useOpenWork.setState({ front: { id: "ia", title: "Economics IA" } });
  openFromWork("ia", "draft");
  openFromWork("ia", "figures");
  expect(beside).toEqual(["draft", "figures"]);
  expect(useOpenWork.getState().asked).toBeNull();
  expect(fullInWork("figures")).toBe(true);
  expect(useOpenWork.getState().asked).toEqual({ id: "ia", how: { full: "figures" } });
  expect(fullInWork("never-from-a-work")).toBe(false);
  stop();
});
