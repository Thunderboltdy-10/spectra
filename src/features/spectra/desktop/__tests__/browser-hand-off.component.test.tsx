// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ signedIn: true, hand: vi.fn(), signOut: vi.fn(), session: {} as Record<string, unknown> }));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: world.signedIn }),
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: "ana@example.test" } } }),
  useClerk: () => ({ signOut: world.signOut, session: world.session }),
}));
vi.mock("@clerk/nextjs/errors", () => ({ isClerkAPIResponseError: () => false }));
vi.mock("convex/react", () => ({ useMutation: () => world.hand }));

import { BrowserHandOff } from "../browser-hand-off";
import { handoffId, newHandoffSecret, openTicket } from "../handoff";

/** Whether the server takes the session as the person's own right now. */
let shown = true;
let secret = "";
const press = async (name: string) => {
  const button = await screen.findByRole("button", { name });
  await act(async () => void fireEvent.click(button));
};

beforeEach(() => {
  shown = true;
  secret = newHandoffSecret();
  world.signedIn = true;
  world.hand.mockReset().mockResolvedValue({});
  world.signOut.mockReset().mockResolvedValue(undefined);
  world.session = {
    startVerification: async () => ({ status: "needs_first_factor", supportedFirstFactors: [{ strategy: "passkey" }] }),
    verifyWithPasskey: async () => {
      shown = true;
      return { status: "complete" };
    },
    getToken: async () => "t",
  };
  window.sessionStorage.clear();
  window.history.replaceState(null, "", `/desktop/sign-in#s=${secret}`);
  vi.stubGlobal("fetch", async () => shown ? Response.json({ ticket: "a-ticket" }) : Response.json({ clerk_error: { reason: "reverification-error" } }, { status: 403 }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("signs the app in without a question for somebody who has just signed in, with what every version of the app takes", async () => {
  render(<BrowserHandOff />);
  await press("Sign in the app");
  await screen.findByText("Back to the app");
  const handed = world.hand.mock.calls[0]![0] as { handoffId: string; sealed: string };
  expect(handed.handoffId).toBe(await handoffId(secret));
  expect(await openTicket(secret, handed.sealed)).toBe("a-ticket");
});

it("asks an older session once, then signs the app in by itself", async () => {
  shown = false;
  render(<BrowserHandOff />);
  await press("Sign in the app");
  expect(screen.getByText("The app stays signed in, so Spectra makes sure it’s you first.")).toBeTruthy();
  expect(world.hand).not.toHaveBeenCalled();
  await press("Confirm it’s me");
  await press("Use passkey");
  await screen.findByText("Back to the app");
  expect(world.hand).toHaveBeenCalledTimes(1);
});

it("left at the question, says the app isn't signed in and can be tried again", async () => {
  shown = false;
  render(<BrowserHandOff />);
  await press("Sign in the app");
  await press("Not now");
  expect(screen.getByRole("alert").textContent).toBe("The app isn’t signed in: you haven’t confirmed that it’s you. Press the button to try again.");
  expect(world.hand).not.toHaveBeenCalled();
  shown = true;
  await press("Sign in the app");
  await screen.findByText("Back to the app");
});

it("sends somebody who isn't signed in here to sign in first, and comes back with the same code", async () => {
  world.signedIn = false;
  render(<BrowserHandOff />);
  expect((await screen.findByRole("link", { name: "Sign in" })).getAttribute("href")).toBe("/sign-in?redirect_url=%2Fdesktop%2Fsign-in");
  cleanup();
  world.signedIn = true;
  expect(window.location.hash).toBe("");
  render(<BrowserHandOff />);
  await press("Sign in the app");
  await screen.findByText("Back to the app");
  expect((world.hand.mock.calls[0]![0] as { handoffId: string }).handoffId).toBe(await handoffId(secret));
});

it("sends somebody with only Google or Microsoft to sign in again, and back to this page", async () => {
  shown = false;
  world.session = { ...world.session, startVerification: async () => ({ status: "needs_first_factor", supportedFirstFactors: [] }) };
  render(<BrowserHandOff />);
  await press("Sign in the app");
  await press("Confirm it’s me");
  await press("Sign in again");
  expect(world.signOut).toHaveBeenCalledWith({ redirectUrl: "/sign-in?redirect_url=%2Fdesktop%2Fsign-in" });
});
