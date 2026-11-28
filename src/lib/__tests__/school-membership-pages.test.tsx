import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ requireActor: vi.fn() }));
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

import { ProfileAnalytics } from "@/features/spectra/profile/profile-analytics";
import SchoolPage from "@/app/(app)/school/page";
import ManageBacPage from "@/app/(app)/managebac/page";

// Resolve the server boundary before rendering client children, as Next does.
async function renderPage(page: typeof SchoolPage) {
  const boundary = (await page()) as ReactElement<{
    children: ReactNode;
  }>;
  const resolve = boundary.type as (props: {
    children: ReactNode;
  }) => ReactNode | Promise<ReactNode>;
  return renderToStaticMarkup(await resolve(boundary.props));
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.requireActor.mockResolvedValue({
    schoolId: "school",
    schoolRole: "student",
  });
});

describe.each([
  ["/school", SchoolPage],
  ["/profile?tab=analytics", (async () => ProfileAnalytics()) as unknown as typeof SchoolPage],
] as const)("school membership boundary on %s", (_path, page) => {
  it("explains missing membership before mounting school readers", async () => {
    auth.requireActor.mockRejectedValue(
      new Error(
        "AUTH_NO_SCHOOL: This account does not have an active school membership.",
      ),
    );
    const html = await renderPage(page);
    expect(html).toContain("Join your school to view school data");
    expect(html).toContain("Accept your school invitation");
    expect(html).toContain('href="/join"');
    expect(readers.school).not.toHaveBeenCalled();
    expect(readers.managebac).not.toHaveBeenCalled();
    expect(readers.analytics).not.toHaveBeenCalled();
    expect(auth.requireActor).toHaveBeenCalledWith({ fresh: true });
  });
  it("mounts the existing surface for a current member", async () => {
    expect(await renderPage(page)).toContain("reader mounted");
    expect(auth.requireActor).toHaveBeenCalledWith({ fresh: true });
  });
  it.each([
    "AUTH_NOT_SIGNED_IN",
    "AUTH_EMAIL_UNVERIFIED",
    "CONVEX_UNAVAILABLE",
  ])("preserves %s failures", async (code) => {
    const error = new Error(code + ": request failed");
    auth.requireActor.mockRejectedValue(error);
    await expect(renderPage(page)).rejects.toBe(error);
    expect(readers.school).not.toHaveBeenCalled();
    expect(readers.managebac).not.toHaveBeenCalled();
    expect(readers.analytics).not.toHaveBeenCalled();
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
