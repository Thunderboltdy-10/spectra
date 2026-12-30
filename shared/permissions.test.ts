import { describe, expect, it } from "vitest";
import {
  CODE_ROWS,
  FIXED,
  NOT_CHECKED,
  PERMISSION_ROWS,
  PROFILES,
  ROWS,
  changedRows,
  decide,
  forCode,
  forMode,
  modeFor,
  narrower,
  permissionsFor,
  profileShown,
  readPermissions,
  storeProfile,
  storeRow,
  toldToModel,
  unreadPermissions,
  type PermissionAction,
} from "./permissions";

const everyChoice = PROFILES.map(permissionsFor);

describe("the one engine", () => {
  it("answers as each profile says", () => {
    const [careful, balanced, full] = everyChoice as [ReturnType<typeof permissionsFor>, ReturnType<typeof permissionsFor>, ReturnType<typeof permissionsFor>];
    for (const row of PERMISSION_ROWS) {
      expect(decide(row, careful)).not.toBe("allow");
      expect(decide(row, full)).toBe("allow");
    }
    expect(PERMISSION_ROWS.filter((row) => decide(row, balanced) === "ask")).toEqual(["publish", "delete", "project_delete", "outside", "keys"]);
    expect(PERMISSION_ROWS.filter((row) => decide(row, balanced) === "refuse")).toEqual(["computer"]);
  });

  it("holds what goes to people and blocks its own permissions and the account, whatever was chosen", () => {
    for (const permissions of everyChoice) {
      for (const reading of [false, true]) {
        expect(decide("send", permissions, { reading })).toBe("ask");
        expect(decide("hand_in", permissions, { reading })).toBe("ask");
        expect(decide("own_permissions", permissions, { reading })).toBe("refuse");
        expect(decide("account", permissions, { reading })).toBe("refuse");
      }
    }
  });

  it("lets no stored value reach a fixed action, the computer, or an action nobody knows", () => {
    const sly = readPermissions({
      permissionProfile: "balanced",
      permissionRows: [...Object.keys(FIXED), "computer", "__proto__", "constructor"].map((row) => ({ row, answer: "allow" })),
    });
    for (const action of Object.keys(FIXED)) expect(decide(action as PermissionAction, sly)).not.toBe("allow");
    expect(decide("computer", sly)).toBe("refuse");
    for (const unknown of ["anything", "constructor", "toString", "__proto__", ""]) expect(decide(unknown as PermissionAction, permissionsFor("full"))).toBe("refuse");
  });

  it("refuses reading only where a row is off", () => {
    const off = readPermissions(storeRow(permissionsFor("balanced"), "mail", "off"));
    expect(decide("mail", off, { reading: true })).toBe("refuse");
    expect(decide("library", permissionsFor("careful"), { reading: true })).toBe("allow");
  });
});

describe("what is stored", () => {
  it("is Balanced when nobody chose, and Careful when the profile isn't known", () => {
    expect(readPermissions(undefined)).toEqual(permissionsFor("balanced"));
    expect(readPermissions({ permissionProfile: "everything" })).toEqual(permissionsFor("careful"));
    expect(readPermissions([{ permissionProfile: "full" }])).toEqual(permissionsFor("balanced"));
  });

  it("only narrows by the older lists, also beside Full access", () => {
    const read = readPermissions({ permissionProfile: "full", permissionAskFirst: ["library", "delete"], permissionReadOff: ["mail"] });
    expect(read.rows).toMatchObject({ library: "ask", mail: "off", delete: "allow" });
  });

  it("is Custom with one row changed, and plain again when it goes back", () => {
    const changed = readPermissions(storeRow(permissionsFor("balanced"), "publish", "allow"));
    expect(profileShown(changed)).toBeNull();
    expect(changedRows(changed)).toEqual([{ row: "publish", answer: "allow" }]);
    expect(profileShown(readPermissions(storeRow(changed, "publish", "ask")))).toBe("balanced");
    expect(readPermissions(storeProfile("careful"))).toEqual(permissionsFor("careful"));
  });

  it("opens the computer by no single row, and closes it by one", () => {
    expect(readPermissions(storeRow(permissionsFor("balanced"), "computer", "allow")).rows.computer).toBe("off");
    expect(readPermissions(storeRow(permissionsFor("full"), "computer", "ask")).rows.computer).toBe("ask");
  });
});

describe("a thread, a project, a helper", () => {
  it("never has more than either side", () => {
    for (const a of everyChoice) for (const b of everyChoice) {
      const both = narrower(a, b);
      for (const row of PERMISSION_ROWS) for (const side of [a, b]) if (decide(row, side) !== "allow") expect(decide(row, both)).not.toBe("allow");
    }
    expect(forMode(permissionsFor("full"), "ask")).toEqual(permissionsFor("careful"));
    expect(forMode(permissionsFor("careful"), "edits")).toEqual(permissionsFor("careful"));
  });

  it("works in the narrower mode", () => {
    expect(modeFor(permissionsFor("careful"), "edits")).toBe("ask");
    expect(modeFor(permissionsFor("full"), "ask")).toBe("ask");
    expect(modeFor(permissionsFor("full"), "plan")).toBe("plan");
    expect(modeFor(permissionsFor("balanced"), undefined)).toBe("edits");
  });

  it("tells the desktop app the same rows, and full only for Full access", () => {
    expect(PROFILES.filter((profile) => forCode(permissionsFor(profile)).full)).toEqual(["full"]);
    expect(Object.keys(forCode(permissionsFor("balanced")).rows)).toEqual([...CODE_ROWS]);
  });
});

it("tells the model what asks and what is refused", () => {
  expect(toldToModel(permissionsFor("balanced"))).toContain(ROWS.outside.label.toLowerCase());
  expect(toldToModel(permissionsFor("full"))).toContain("press Send");
});

describe("a choice that couldn't be read", () => {
  it("lets nothing through, and never says that they said no", () => {
    const unread = narrower(permissionsFor("full"), unreadPermissions());
    for (const row of PERMISSION_ROWS) for (const reading of [true, false]) expect(decide(row, unread, { reading })).toBe("refuse");
    expect(toldToModel(unread)).toContain("couldn't read just now");
    expect(toldToModel(unread)).not.toMatch(/chose|turned off/);
    expect(NOT_CHECKED).toContain("They did not say no");
  });
});
