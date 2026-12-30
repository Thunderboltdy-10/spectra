// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CodeRules } from "../protocol";
import { storeProfile, type Profile } from "../../../../../../shared/permissions";

const computer = vi.hoisted(() => ({ ask: vi.fn(), old: false, ai: {} as unknown }));
vi.mock("../protocol", () => ({ askCode: (...given: unknown[]) => (computer.old ? Promise.reject(new Error("Unknown request")) : computer.ask(...given)) }));
vi.mock("../../../ai/model-panel", () => ({ ModelNow: () => null, ModelPanel: () => null }));
vi.mock("@/components/spectra-prism-optic", () => ({ PrismLoader: () => null }));
vi.mock("../use-code", () => ({ sentence: String }));
vi.mock("../../../settings/preference-store", () => ({ useSpectraPreferences: () => ({ preferences: { ai: computer.ai } }) }));

import { IslandMenu } from "../../../island/island-menu";
import { ModeRow } from "../mode-row";

const rules = (more: Partial<CodeRules> = {}): CodeRules => ({ neverAsk: false, kept: [], ...more });
const show = async (mode: "ask" | "edits" | "plan" = "edits") => {
  const onMode = vi.fn();
  await act(async () => void render(<><IslandMenu label="Auto" agent={null} chosen={null} agents={[]} sends={0} unread={0} onChoose={() => undefined} /><ModeRow projectId="p" mode={mode} onMode={onMode} /></>));
  return onMode;
};
const icon = () => screen.getByRole("button", { name: /Agent, model and threads/, hidden: true });
/** The menu on the island's icon, opened when it isn't. */
const menu = async () => {
  if (!screen.queryByRole("button", { name: /^Permissions/ })) await act(async () => void fireEvent.click(icon()));
  return screen.getByRole("button", { name: /^Permissions/ });
};
const now = async () => (await menu()).textContent!.replace("Permissions", "");
const openMenu = async () => { const row = await menu(); await act(async () => void fireEvent.click(row)); };
const offered = () => screen.getAllByRole("radio").map((row) => row.querySelector("span > span")!.textContent);
const general = (profile: Profile) => { computer.ai = storeProfile(profile); };

beforeEach(() => { computer.ask.mockReset(); computer.ask.mockResolvedValue(rules()); computer.old = false; computer.ai = {}; });
afterEach(cleanup);

describe("how freely a project works", () => {
  it("uses the names of Settings, without Full access where the desktop app can't ask for it", async () => {
    computer.old = true;
    const onMode = await show();
    expect(await now()).toBe("Balanced");
    await openMenu();
    expect(offered()).toEqual(["Careful", "Balanced", "Plan only"]);
    fireEvent.click(screen.getByText("Plan only"));
    await waitFor(() => expect(onMode).toHaveBeenCalledWith("plan"));
  });

  it("shows the narrower of the project's choice and the general one", async () => {
    general("careful");
    computer.ask.mockResolvedValue(rules({ neverAsk: true, fullAccess: true }));
    await show("edits");
    expect(await now()).toBe("Careful");
    await openMenu();
    expect(offered()).toEqual(["Careful", "Plan only"]);
    cleanup();
    general("full");
    await show("ask");
    expect(await now()).toBe("Careful");
  });

  it("is Full access only once this computer agreed to it", async () => {
    general("full");
    await show();
    expect(await now()).toBe("Balanced");
    cleanup();
    computer.ask.mockResolvedValue(rules({ fullAccess: true }));
    await show();
    expect(await now()).toBe("Full access");
  });

  it("lists what isn't asked any more, and each can be taken back", async () => {
    computer.ask.mockImplementation(async (what: string) => (what === "forget-rule" ? rules() : rules({ kept: [{ key: "k", label: "npm publish", at: 1 }] })));
    await show();
    await openMenu();
    fireEvent.click(screen.getByLabelText("Ask again: npm publish"));
    expect(computer.ask).toHaveBeenCalledWith("forget-rule", { projectId: "p", key: "k" });
    await waitFor(() => expect(screen.queryByText("Not asked any more")).toBeNull());
  });

  it("gives a project Full access only as the computer answered, and takes it back", async () => {
    let agrees = false;
    let on = false;
    computer.ask.mockImplementation(async (what: string, input: { on?: boolean }) => {
      if (what === "never-ask") on = agrees && Boolean(input.on);
      return rules({ neverAsk: on });
    });
    const onMode = await show();
    await openMenu();
    // A no in the desktop app's own window.
    await act(async () => void fireEvent.click(screen.getByText("Full access")));
    expect(await now()).toBe("Balanced");
    agrees = true;
    await openMenu();
    await act(async () => void fireEvent.click(screen.getByText("Full access")));
    expect(await now()).toBe("Full access");
    await openMenu();
    await act(async () => void fireEvent.click(screen.getByText("Careful")));
    expect(computer.ask).toHaveBeenLastCalledWith(expect.stringMatching(/never-ask|rules/), expect.anything());
    expect(on).toBe(false);
    expect(onMode).toHaveBeenCalledWith("ask");
  });
});
