import { describe, expect, it } from "vitest";
import {
  alwaysAllowLabel,
  askingCategory,
  permissionDecision,
  permissionSummary,
  readPermissionPrefs,
  withThreadAllows,
} from "../permissions";
import {
  CATEGORY_PERMISSION,
  PERMISSION_CATEGORIES,
  areaChoice,
  areaChoicePatch,
  patchTouchesAiPermissions,
} from "@/features/spectra/settings/schema/ai-permissions";
import { preferenceLayerValuesSchema } from "@/features/spectra/settings/schema/preferences";
import { permissionAreaForTool } from "../../../commands/ai-reach";

describe("permission classes", () => {
  const none = readPermissionPrefs(undefined);

  it("runs reads and changes by default", () => {
    expect(permissionDecision("read", undefined, none, "library")).toBe("allow");
    expect(permissionDecision("write", undefined, none, "calendar")).toBe("allow");
    expect(permissionDecision("settings", "settings", none)).toBe("allow");
    expect(permissionDecision("settings", "connections", none)).toBe("allow");
  });

  it("always asks for Outward and Remove, whatever is stored", () => {
    const everything = readPermissionPrefs({ permissionFullControl: true, permissionAllow: [...PERMISSION_CATEGORIES] });
    for (const category of PERMISSION_CATEGORIES.filter((entry) => ["outward", "remove"].includes(CATEGORY_PERMISSION[entry].class))) {
      expect(permissionDecision("irreversible", category, none)).toBe("ask");
      expect(permissionDecision("irreversible", category, everything)).toBe("ask");
      expect(permissionDecision("irreversible", category, withThreadAllows(none, [category]))).toBe("ask");
      expect(alwaysAllowLabel(category)).toBeUndefined();
    }
    expect(permissionDecision("irreversible", undefined, none)).toBe("ask");
  });

  it("asks before a Change only in an area set to Ask first", () => {
    const prefs = readPermissionPrefs({ permissionAskFirst: ["library", "nonsense"] });
    expect(prefs.permissionAskFirst).toEqual(["library"]);
    expect(permissionDecision("write", askingCategory("write", undefined, "library"), prefs, "library")).toBe("ask");
    expect(permissionDecision("write", undefined, prefs, "calendar")).toBe("allow");
    expect(alwaysAllowLabel("library_changes")).toBe("Always allow Library changes");
    // An Allow in the thread covers the rest of that thread.
    expect(permissionDecision("write", "library_changes", withThreadAllows(prefs, ["library_changes"]), "library")).toBe("allow");
  });

  it("refuses reads only in an area turned off", () => {
    const prefs = readPermissionPrefs({ permissionReadOff: ["calendar"] });
    expect(permissionDecision("read", undefined, prefs, "calendar")).toBe("deny");
    expect(permissionDecision("read", undefined, prefs, "library")).toBe("allow");
    expect(permissionSummary(prefs)).toMatch(/turned off reading Calendar/);
  });

  it("finds the area from the catalog action a tool runs", () => {
    expect(permissionAreaForTool("calendar", { action: "add_event" })).toBe("calendar");
    expect(permissionAreaForTool("organize_library", { action: "pin" })).toBe("library");
    expect(permissionAreaForTool("devices", { action: "pair" })).toBe("connections");
    expect(permissionAreaForTool("open_in_spectra", { destination: "library" })).toBeUndefined();
  });

  it("summarises the choices in plain lines", () => {
    expect(permissionSummary(none)).toContain("always ask the user first");
    expect(permissionSummary(readPermissionPrefs({ permissionAskFirst: ["calendar"] }))).toContain("Changes in Calendar ask first");
  });

  it("stores the choices in the existing preference layer and drops the old ones", () => {
    const parsed = preferenceLayerValuesSchema.parse({ ai: { permissionAskFirst: ["desktop"], permissionFullControl: true } });
    expect(parsed.ai).toEqual({ permissionAskFirst: ["desktop"] });
  });

  it("recognises a patch that would change the AI's own permissions", () => {
    expect(patchTouchesAiPermissions({ ai: { permissionAskFirst: [] } })).toBe(true);
    expect(patchTouchesAiPermissions({ ai: { permissionReadOff: ["library"] } })).toBe(true);
    expect(patchTouchesAiPermissions({ permissionAllow: ["settings"] })).toBe(true);
    expect(patchTouchesAiPermissions({ ai: { researchDepth: "deep" } })).toBe(false);
    expect(patchTouchesAiPermissions({ appearance: { theme: "dark" } })).toBe(false);
  });
});

describe("permission settings rows", () => {
  const base = { permissionAskFirst: [], permissionReadOff: [] };

  it("moves one area between Read and change, Ask before changes and Don't read", () => {
    expect(areaChoice(base, "library")).toBe("allow");
    const ask = areaChoicePatch(base, "library", "ask");
    expect(ask).toEqual({ permissionAskFirst: ["library"], permissionReadOff: [] });
    const off = areaChoicePatch(ask, "library", "off");
    expect(off).toEqual({ permissionAskFirst: ["library"], permissionReadOff: ["library"] });
    expect(areaChoice(off, "library")).toBe("off");
    expect(areaChoicePatch(off, "library", "allow")).toEqual(base);
  });
});
