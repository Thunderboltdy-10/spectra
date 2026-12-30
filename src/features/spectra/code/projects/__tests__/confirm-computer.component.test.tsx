// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ session: {} as Record<string, ReturnType<typeof vi.fn>>, signOut: vi.fn(), app: null as object | null }));
vi.mock("@clerk/nextjs", () => ({ useClerk: () => ({ session: world.session, signOut: world.signOut }) }));
vi.mock("@clerk/nextjs/errors", () => ({ isClerkAPIResponseError: (error: object) => "errors" in error }));
vi.mock("@/features/spectra/desktop/desktop", () => ({ useDesktop: () => world.app }));
let words = 0;
vi.mock("../../say", () => ({ aWordFor: async (computer: string) => ({ word: `word-${(words += 1)}`, computer }) }));
vi.mock("../../../bridge/client", () => ({ loadBridgeSession: () => ({}), loadBridgeStatusCache: () => ({ deviceId: "here" }) }));

import { askGit, bringRepository } from "../git-client";
import { ConfirmComputer } from "../github/confirm-computer";

/** The server: it wants the yes until the proof was shown. */
let proved = false;
let yes = false;
let asked: Array<{ path: string; body: Record<string, unknown> }> = [];
const answer = (status: number, body: object) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  [proved, yes, asked, words] = [false, false, [], 0];
  world.app = null;
  world.signOut.mockReset().mockResolvedValue(undefined);
  world.session = {
    startVerification: vi.fn(async () => ({ status: "needs_first_factor", supportedFirstFactors: [{ strategy: "reset_password_email_code" }, { strategy: "password" }], supportedSecondFactors: null })),
    attemptFirstFactorVerification: vi.fn(async ({ password }: { password: string }) => {
      if (password !== "right") throw { errors: [{ code: "form_password_incorrect" }] };
      proved = true;
      return { status: "complete" };
    }),
    attemptSecondFactorVerification: vi.fn(async () => {
      proved = true;
      return { status: "complete" };
    }),
    getToken: vi.fn(async () => "t"),
  };
  vi.stubGlobal("fetch", async (path: string, init: { body: string }) => {
    asked.push({ path, body: JSON.parse(init.body) as Record<string, unknown> });
    if (path.endsWith("/computers")) {
      yes ||= proved;
      return yes ? answer(200, { confirmed: true }) : answer(403, { clerk_error: { reason: "reverification-error" } });
    }
    return yes ? answer(200, { pull: null, projectId: "p" }) : answer(409, { confirm: { id: "pc", name: "Studio PC", since: Date.UTC(2027, 0, 4, 12) } });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Push, up to the question. */
async function pushed() {
  render(<ConfirmComputer />);
  const done = askGit("push", "code-1", {}, "pc").then(() => "pushed", (error: Error) => error.message);
  await screen.findByText("Confirm it’s you");
  return { done };
}
const git = () => asked.filter(({ path }) => path.endsWith("/git"));

describe("the first time a computer works with GitHub", () => {
  it("asks for what they sign in with, says when that was wrong, and then does what was pressed, once", async () => {
    const { done } = await pushed();
    // So that a computer somebody else connected under a name they know is seen for what it is.
    expect(screen.getByText(/It was connected to your account on .*4/).textContent).toContain("take it out on the Devices page");
    await press("Confirm it’s me");
    type("Your password", "wrong");
    await press("Confirm it’s me");
    expect(screen.getByRole("alert").textContent).toBe("That isn’t your password.");
    expect((screen.getByLabelText("Your password") as HTMLInputElement).value).toBe("");
    type("Your password", "right");
    await press("Confirm it’s me");
    expect(await done).toBe("pushed");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(world.session.getToken).toHaveBeenCalledWith({ skipCache: true });
    // The computer gets a new word: the first may have run out meanwhile.
    expect(git().map(({ body }) => (body.goAhead as { word: string }).word)).toEqual(["word-1", "word-2"]);
    expect(JSON.stringify(asked)).not.toMatch(/right|wrong/);
  });

  it("asks for the second step of somebody who has one", async () => {
    world.session.attemptFirstFactorVerification = vi.fn(async () => ({ status: "needs_second_factor", supportedSecondFactors: [{ strategy: "backup_code" }, { strategy: "totp" }] }));
    const { done } = await pushed();
    await press("Confirm it’s me");
    type("Your password", "right");
    await press("Confirm it’s me");
    type("The code from your authenticator app", "123 456");
    await press("Confirm it’s me");
    expect(world.session.attemptSecondFactorVerification).toHaveBeenCalledWith({ strategy: "totp", code: "123456" });
    expect(await done).toBe("pushed");
  });

  it("left alone sends nothing more and says so", async () => {
    const { done } = await pushed();
    await press("Not now");
    expect(await done).toBe("Nothing was sent: you haven’t confirmed that it’s you.");
    expect(git()).toHaveLength(1);
  });

  it("sends somebody with only Google or Microsoft to sign in again, back to this page", async () => {
    world.session.startVerification = vi.fn(async () => ({ status: "needs_first_factor", supportedFirstFactors: [] }));
    await pushed();
    await press("Confirm it’s me");
    await press("Sign in again");
    expect(world.signOut).toHaveBeenCalledWith({ redirectUrl: `/sign-in?redirect_url=${encodeURIComponent("/")}` });
    await press("Not now");
  });

  it("in Spectra for desktop, where signing in is handed on, sends them to the browser", async () => {
    world.app = {};
    world.session.startVerification = vi.fn(async () => ({ status: "needs_first_factor", supportedFirstFactors: null }));
    await pushed();
    await press("Confirm it’s me");
    expect(screen.getByText(/Open Spectra in your browser/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull();
    await press("Close");
  });
});

it("brings a repository to this very computer, by name", async () => {
  yes = true;
  await bringRepository("ana/snake");
  expect(asked[0]!.body).toMatchObject({ repository: "ana/snake", computer: "here", goAhead: { computer: "" } });
  expect(asked).toHaveLength(1);
});

it("doesn't wait for an answer where nothing can ask", async () => {
  await expect(askGit("push", "code-1", {}, "pc")).rejects.toThrow("Nothing was sent");
});
