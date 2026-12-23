// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Session = null | undefined | {
  account: { email: string; platformOperator: boolean };
  memberships: Array<{ status: string; school: { status: string } | null }>;
  catalog: object | null;
};
const state = vi.hoisted(() => ({
  session: undefined as unknown,
  userId: "clerk-1" as string | null,
  signOut: vi.fn(),
  accept: vi.fn(async () => ({ joined: false })),
  saveSchool: vi.fn(async () => ({ status: "saved" })),
  mySchool: null as string | null,
}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, userId: state.userId }),
  useClerk: () => ({ signOut: state.signOut }),
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: "new@example.test" } } }),
}));
const nav = vi.hoisted(() => ({ pathname: "/home" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useConvexAuth: () => ({ isAuthenticated: true }),
    useQuery: () => state.mySchool,
    // The gate asks for two mutations: taking up a waiting invitation, and saving a school.
    useMutation: (reference: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(reference) === "landingRequests:setMySchool" ? state.saveSchool : state.accept,
  };
});
vi.mock("@/features/spectra/data/use-kept-query", () => ({ useQuery: () => state.session }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/components/auth/auth-shell", () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

import { AccountGate } from "../account-gate";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  state.accept.mockClear();
  state.saveSchool.mockClear();
  state.mySchool = null;
  vi.unstubAllGlobals();
});

function show(session: Session) {
  state.session = session;
  return render(<AccountGate><p>The app</p></AccountGate>);
}

const member = { account: { email: "a@example.test", platformOperator: false }, memberships: [{ status: "active", school: { status: "active" } }], catalog: {} };

describe("AccountGate", () => {
  it("starts the next page at sign-in once the session has ended, and leaves the open one alone", () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { pathname: "/library/w1", search: "?a=1", replace });
    const view = show(member);
    state.userId = null;
    view.rerender(<AccountGate><p>The app</p></AccountGate>);
    expect(replace).not.toHaveBeenCalled();
    nav.pathname = "/library/w1";
    view.rerender(<AccountGate><p>The app</p></AccountGate>);
    expect(replace).toHaveBeenCalledWith("/sign-in?redirect_url=%2Flibrary%2Fw1%3Fa%3D1");
    state.userId = "clerk-1";
    nav.pathname = "/home";
  });

  it("opens the app for a school member", () => {
    show(member);
    expect(screen.getByText("The app")).toBeTruthy();
  });

  it("asks an uninvited email for its school, and keeps the app shut", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: false, error: { code: "IDENTITY_NOT_INVITED" } }), { status: 403 }));
    show(null);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Which school are you from?" })).toBeTruthy());
    expect(screen.getByText("new@example.test")).toBeTruthy();
    expect(screen.queryByText("The app")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("waits while a first sign-in makes the account", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    show(null);
    expect(await screen.findByText("Setting up your account…")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("takes up a waiting invitation for an account with no school, without asking", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    state.accept.mockResolvedValueOnce({ joined: true });
    show({ ...member, memberships: [], catalog: null });
    expect(screen.getByText("Opening your school…")).toBeTruthy();
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("asks an account with no invitation which school it is from, for the platform team", async () => {
    show({ ...member, memberships: [], catalog: null });
    expect(await screen.findByRole("heading", { name: "Which school are you from?" })).toBeTruthy();
    expect(screen.queryByText("The app")).toBeNull();
    fireEvent.change(screen.getByLabelText("Your school"), { target: { value: "Colegio Base, Madrid" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(state.saveSchool).toHaveBeenCalledWith({ school: "Colegio Base, Madrid" }));
  });

  it("says when the school itself is switched off", () => {
    show({ ...member, memberships: [{ status: "active", school: { status: "suspended" } }], catalog: null });
    expect(screen.getByRole("heading", { name: "Your school is not active" })).toBeTruthy();
  });

  it("lets a platform operator with no school into the platform console only", async () => {
    const operator = { ...member, account: { ...member.account, platformOperator: true }, memberships: [], catalog: null };
    show(operator);
    expect(await screen.findByRole("heading", { name: "Which school are you from?" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the platform console" }).getAttribute("href")).toBe("/superadmin");
    cleanup();
    nav.pathname = "/superadmin";
    show(operator);
    expect(screen.getByText("The app")).toBeTruthy();
    nav.pathname = "/home";
  });
});
