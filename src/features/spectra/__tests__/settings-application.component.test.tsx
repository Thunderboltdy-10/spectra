// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/components/theme-provider";
import { SettingsApplication } from "@/features/spectra/settings/ui/settings-application";
import { DEFAULT_SPECTRA_PREFERENCES } from "@/features/spectra/settings/schema";
import { spectraBus } from "@/features/spectra/events";

// The page header's command bar measures its room.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

/*
 * The preference store reads auth state through Convex's provider context.
 * This contract test mounts the settings surface bare (no providers), which
 * is the signed-out, local-preferences shape — so the auth hook is answered
 * and its (skipped) queries directly instead of requiring a full provider tree.
 */
vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: false }),
  // Signed out, every query is skipped: nothing to read.
  useQuery: () => undefined,
  // Nor to write.
  useMutation: () => Object.assign(async () => null, { withOptimisticUpdate: () => async () => null }),
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  spectraBus.setQuery("side.open", null);
});

describe("Settings application accessibility contract", () => {
  it("provides stable navigation and only labelled controls with product effects", () => {
    render(
      <ThemeProvider>
        <SettingsApplication initialSection="ai" />
      </ThemeProvider>,
    );
    expect(
      screen.getByRole("navigation", { name: "Settings sections" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Spectra AI", level: 2 }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Conversations",
        level: 2,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Continue the current conversation" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Appearance" }));
    expect(
      screen.getByRole("heading", { name: "Appearance", level: 2 }),
    ).toBeTruthy();
    // Motion is Full, Reduced or None (LIFE.md).
    expect(screen.getByRole("combobox", { name: "Motion" }).textContent).toContain("Full");
  });

  describe("permissions", () => {
    const show = (ai?: object) => {
      if (ai) window.localStorage.setItem("spectra:preferences:v2", JSON.stringify({ ...DEFAULT_SPECTRA_PREFERENCES, ai: { ...DEFAULT_SPECTRA_PREFERENCES.ai, ...ai } }));
      render(
        <ThemeProvider>
          <SettingsApplication initialSection="permissions" />
        </ThemeProvider>,
      );
    };
    const stored = () => (JSON.parse(window.localStorage.getItem("spectra:preferences:v2") ?? "null") as { ai?: Record<string, unknown> } | null)?.ai;
    const chosen = () => screen.getAllByRole("radio").filter((radio) => radio.getAttribute("aria-checked") === "true" || (radio as HTMLInputElement).checked).map((radio) => radio.textContent || radio.getAttribute("aria-label"));

    it("starts as Balanced, and one row changed makes it Custom with a way back", () => {
      show();
      expect(chosen()[0]).toContain("Balanced");
      const row = screen.getByRole("combobox", { name: "Sharing and publishing" });
      expect(row.textContent).toContain("Ask first");
      fireEvent.keyDown(row, { key: "Enter" });
      fireEvent.click(row);
      fireEvent.click(screen.getByRole("option", { name: "Allow" }));
      expect(stored()).toMatchObject({ permissionProfile: "balanced", permissionRows: [{ row: "publish", answer: "allow" }] });
      expect(chosen()).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Back to Balanced" }));
      expect(stored()).toMatchObject({ permissionProfile: "balanced", permissionRows: [] });
    });

    it("gives Full access only after it is confirmed", () => {
      show();
      fireEvent.click(screen.getByRole("radio", { name: /Full access/ }));
      expect(stored()?.permissionProfile ?? "balanced").toBe("balanced");
      fireEvent.click(screen.getByRole("button", { name: "Give Full access" }));
      expect(stored()).toMatchObject({ permissionProfile: "full" });
    });

    it("shows older choices as they still hold, and what is always so", () => {
      show({ permissionAskFirst: ["calendar"], permissionReadOff: ["mail"] });
      expect(screen.getByRole("combobox", { name: "Calendar and tasks" }).textContent).toContain("Ask first");
      expect(screen.getByRole("combobox", { name: "Mail" }).textContent).toContain("Off");
      expect(screen.getAllByText("Waits for you")).toHaveLength(2);
      expect(screen.getAllByText("Never")).toHaveLength(2);
    });
  });

  it("persists a setting as one versioned device preference document", () => {
    render(
      <ThemeProvider>
        <SettingsApplication initialSection="writing" />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByRole("switch", { name: "Smart completion" }));
    const stored = JSON.parse(
      window.localStorage.getItem("spectra:preferences:v2") ?? "null",
    ) as { version?: number; writing?: { smartCompletion?: boolean } } | null;
    expect(stored).toMatchObject({
      version: 2,
      writing: { smartCompletion: false },
    });
  });

  it("hides deleted command ids and exposes rename for living ones, and no retired size or expanded controls", async () => {
    window.localStorage.setItem(
      "spectra:preferences:v2",
      JSON.stringify({
        ...DEFAULT_SPECTRA_PREFERENCES,
        workbar: {
          document: {
            commands: {
              "document.format.bold": { pinned: true, label: "Strong" },
              "document.format.ghostFromNova": { pinned: true, label: "Dead control" },
            },
          },
        },
      }),
    );
    render(
      <ThemeProvider>
        <SettingsApplication initialSection="appearance" />
      </ThemeProvider>,
    );
    expect(await screen.findByDisplayValue("Strong")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Name on the workbar for Bold" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Button size for Bold" })).toBeNull();
    expect(screen.queryByText("Expanded workbar")).toBeNull();
    expect(screen.queryByDisplayValue("Dead control")).toBeNull();
    expect(screen.queryByText("document.format.ghostFromNova")).toBeNull();
  });
  it("folds the section list into a popover while the Side holds artifact", async () => {
    spectraBus.setQuery("side.open", { kind: "work" });
    render(
      <ThemeProvider>
        <SettingsApplication initialSection="ai" />
      </ThemeProvider>,
    );
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spectra AI. Choose a settings section" }));
    fireEvent.click(await screen.findByRole("button", { name: "Appearance" }));
    expect(screen.getByRole("heading", { name: "Appearance", level: 2 })).toBeTruthy();
  });
});
