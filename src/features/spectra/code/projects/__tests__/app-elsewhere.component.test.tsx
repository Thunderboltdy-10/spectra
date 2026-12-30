// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const line = vi.hoisted(() => ({ ask: vi.fn() }));
const letIn = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../afar/computers", () => ({ computer: () => ({ line }) }));
vi.mock("../afar/letting-in", () => ({ askToBeLetIn: letIn, NotLetIn: class extends Error {} }));
vi.mock("../../../bridge/device-relay", () => ({
  RELAY_PROTOCOL: "spectra",
  freshRelayTicket: async () => ({ ticket: "t" }),
  keepTicketFresh: () => () => undefined,
  computerLineUrl: (_ticket: unknown, provider: string, computer: string, app: { project: string; pass: string }) => `ws://hub/${provider}/${computer}/${app.project}/${app.pass}`,
}));

import { useAppAddress } from "../afar/use-app-address";

const dialed: string[] = [];
beforeEach(() => {
  dialed.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal("WebSocket", class { static OPEN = 1; constructor(address: string) { dialed.push(address); } close() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("opens no line to a running app from a device that isn't let in, and goes on once it is", async () => {
  line.ask.mockResolvedValueOnce({ needs: "trust" }).mockResolvedValue({ pass: "word" });
  const { result } = renderHook(() => useAppAddress("pc", "p1", true));
  await waitFor(() => expect(result.current.now.is).toBe("outside"));
  expect(dialed).toEqual([]);
  await act(async () => result.current.letIn());
  await waitFor(() => expect(dialed).toEqual(["ws://hub/app/pc/p1/word"]));
  expect(letIn).toHaveBeenCalledOnce();
  expect(line.ask).toHaveBeenCalledWith({ do: "see-app", projectId: "p1" }, expect.any(Number));
});
