import { describe, expect, it } from "vitest";
import { askingCategory, heldOptions, permissionDecision, permissionSummary, readPermissionPrefs, threadAllowLabel, withThreadAllows } from "../permissions";
import { CATEGORY_PERMISSION, PERMISSION_CATEGORIES, categoryHeld, patchTouchesAiPermissions } from "@/features/spectra/settings/schema/ai-permissions";
import { preferenceLayerValuesSchema } from "@/features/spectra/settings/schema/preferences";
import { permissionAreaForTool } from "../../../commands/ai-reach";
import { storeProfile } from "../../../../../../shared/permissions";

const careful = readPermissionPrefs(storeProfile("careful"));
const balanced = readPermissionPrefs(undefined);
const full = readPermissionPrefs(storeProfile("full"));
const goesOut = PERMISSION_CATEGORIES.filter((entry) => ["outward", "remove"].includes(CATEGORY_PERMISSION[entry].class));

describe("the run loop on the one engine", () => {
  it("lets ordinary work go ahead when nothing was chosen", () => {
    expect(permissionDecision("read", undefined, balanced, "library")).toBe("allow");
    expect(permissionDecision("write", undefined, balanced, "calendar")).toBe("allow");
    expect(permissionDecision("settings", "settings", balanced)).toBe("allow");
    for (const category of goesOut) expect(permissionDecision("irreversible", category, balanced)).toBe("ask");
    expect(permissionDecision("irreversible", undefined, balanced)).toBe("ask");
  });

  it("asks before every change when Careful, and never before reading", () => {
    for (const category of PERMISSION_CATEGORIES) expect(permissionDecision("write", category, careful)).toBe("ask");
    expect(permissionDecision("write", undefined, careful, "library")).toBe("ask");
    expect(permissionDecision("read", undefined, careful, "library")).toBe("allow");
  });

  it("asks nothing with Full access but holds what goes to people", () => {
    for (const category of PERMISSION_CATEGORIES) expect(permissionDecision("irreversible", category, full)).toBe(categoryHeld(category) ? "ask" : "allow");
    expect(categoryHeld("external_send")).toBe(true);
    expect(heldOptions("external_send")?.map((option) => option.label)).toEqual(["Send", "Don't send"]);
  });

  it("covers the rest of a thread only for ordinary changes", () => {
    expect(permissionDecision("write", "library_changes", withThreadAllows(careful, ["library_changes"]), "library")).toBe("allow");
    expect(permissionDecision("write", undefined, withThreadAllows(careful, ["library_changes"]), "calendar")).toBe("ask");
    for (const category of goesOut) {
      expect(permissionDecision("irreversible", category, withThreadAllows(balanced, [category]))).toBe("ask");
      expect(threadAllowLabel(category)).toBeUndefined();
    }
    expect(threadAllowLabel("library_changes")).toBeTruthy();
  });

  it("keeps older choices as narrow as they were, and reads no older allow", () => {
    const older = readPermissionPrefs({ permissionAskFirst: ["library", "nonsense"], permissionReadOff: ["calendar"], permissionFullControl: true, permissionAllow: [...PERMISSION_CATEGORIES] });
    expect(permissionDecision("write", askingCategory("write", undefined, "library"), older, "library")).toBe("ask");
    expect(permissionDecision("read", undefined, older, "calendar")).toBe("deny");
    expect(permissionDecision("write", undefined, older, "mail")).toBe("allow");
    for (const category of goesOut) expect(permissionDecision("irreversible", category, older)).toBe("ask");
  });

  it("finds the area from the catalog action a tool runs", () => {
    expect(permissionAreaForTool("calendar", { action: "add_event" })).toBe("calendar");
    expect(permissionAreaForTool("organize_library", { action: "pin" })).toBe("library");
    expect(permissionAreaForTool("devices", { action: "pair" })).toBe("connections");
    expect(permissionAreaForTool("open_in_spectra", { destination: "library" })).toBeUndefined();
  });

  it("knows the area of everything that reads the person's own things", () => {
    expect(permissionAreaForTool("read_mail", {})).toBe("mail");
    expect(permissionAreaForTool("list_library", {})).toBe("library");
    expect(permissionAreaForTool("read_calendar", {})).toBe("calendar");
    expect(permissionAreaForTool("read_school_data", {})).toBe("connections");
  });

  it("tells the model the choice, and that sending waits on each", () => {
    for (const prefs of [careful, balanced, full]) {
      expect(permissionSummary(prefs)).toContain("press Send");
      expect(permissionSummary(prefs)).toContain("never change your own permissions");
    }
    expect(permissionSummary(full)).toContain("full access");
  });

  it("drops choices from before the ones that are read", () => {
    expect(preferenceLayerValuesSchema.parse({ ai: { permissionAskFirst: ["desktop"], permissionFullControl: true } }).ai).toEqual({ permissionAskFirst: ["desktop"] });
  });

  it("recognises every shape of a patch that would change the AI's own permissions", () => {
    for (const patch of [
      { ai: { permissionProfile: "full" } },
      { ai: { permissionRows: [{ row: "delete", answer: "allow" }] } },
      { ai: { permissionAskFirst: [] } },
      { ai: { permissionReadOff: ["library"] } },
      { ai: { suggestEdits: false } },
      { permissionAllow: ["settings"] },
      { appearance: { theme: "dark", ai: { PermissionProfile: "full" } } },
      [{ ai: { permissionProfile: "full" } }],
      '{"ai":{"permissionProfile":"full"}}',
      { ai: '{"permissionProfile":"full"}' },
    ]) expect(patchTouchesAiPermissions(patch), JSON.stringify(patch)).toBe(true);
    expect(patchTouchesAiPermissions({ ai: { researchDepth: "deep" } })).toBe(false);
    expect(patchTouchesAiPermissions({ appearance: { theme: "dark" } })).toBe(false);
  });
});
