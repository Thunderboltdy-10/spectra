import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ requireActor: vi.fn() }));
const session = vi.hoisted(() => ({ now: undefined as { catalog: { schoolId: string } | null } | undefined }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); },
}));
const readers = vi.hoisted(() => ({
  school: vi.fn(),
  managebac: vi.fn(),
  analytics: vi.fn(),
}));
vi.mock("@/lib/auth-server", async (original) => ({
  ...(await original<typeof import("@/lib/auth-server")>()),
  requireActor: auth.requireActor,
}));
vi.mock("@/components/layout/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/features/spectra/school/school-page", () => ({
  SchoolPage: () => {
    readers.school();
    return <p>School reader mounted</p>;
  },
}));
vi.mock("@/features/spectra/pages/managebac-integration-shell", () => ({
  ManageBacIntegrationShell: () => {
    readers.managebac();
    return <p>ManageBac reader mounted</p>;
  },
}));

vi.mock("@/features/spectra/pages/analytics-shell", () => ({
  AnalyticsShell: () => {
    readers.analytics();
    return <p>Analytics reader mounted</p>;
  },
}));

vi.mock("@/features/spectra/data/use-session", () => ({ useSession: () => session.now }));

import { ProfileAnalytics } from "@/features/spectra/profile/profile-analytics";
import SchoolPage, { dynamic } from "@/app/(app)/school/page";
import ManageBacPage from "@/app/(app)/managebac/page";

beforeEach(() => {
  vi.clearAllMocks();
  session.now = { catalog: { schoolId: "school" } };
});

describe.each([
  ["/school", SchoolPage],
  ["/profile/activity", ProfileAnalytics],
] as const)("school membership boundary on %s", (_path, Page) => {
  it("explains missing membership instead of mounting school readers", () => {
    session.now = { catalog: null };
    const html = renderToStaticMarkup(<Page />);
    expect(html).toContain("Join your school to view school data");
    expect(html).toContain("Accept your school invitation");
    expect(html).toContain('href="/join"');
    expect(readers.school).not.toHaveBeenCalled();
    expect(readers.analytics).not.toHaveBeenCalled();
  });

  it("mounts the page for a current member, and at once while the session is on its way", () => {
    expect(renderToStaticMarkup(<Page />)).toContain("reader mounted");
    session.now = undefined;
    expect(renderToStaticMarkup(<Page />)).toContain("reader mounted");
  });

  it("asks nothing of the server, so the page can be one file for everyone", () => {
    renderToStaticMarkup(<Page />);
    expect(auth.requireActor).not.toHaveBeenCalled();
    expect(dynamic).toBe("force-static");
  });
});

describe("legacy ManageBac route", () => {
  it.each(["student", "teacher"])("returns a %s to their personal School page", async (schoolRole) => {
    auth.requireActor.mockResolvedValue({ schoolId: "school", schoolRole });
    await expect(ManageBacPage()).rejects.toThrow("REDIRECT:/school");
    expect(auth.requireActor).toHaveBeenCalledWith({ fresh: true });
    expect(readers.managebac).not.toHaveBeenCalled();
  });

  it("takes school admins to ManageBac in School admin", async () => {
    auth.requireActor.mockResolvedValue({ schoolId: "school", schoolRole: "school_admin" });
    await expect(ManageBacPage()).rejects.toThrow("REDIRECT:/admin?tab=integrations");
    expect(readers.managebac).not.toHaveBeenCalled();
  });
});
