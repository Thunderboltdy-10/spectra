// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSection } from "../account-section";

const clerk = vi.hoisted(() => ({
  signOut: vi.fn(async (then: () => void) => then()),
  openUserProfile: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({ useClerk: () => clerk }));
vi.mock("../../administration/identity", () => ({
  readIdentity: async () => ({ account: { email: "student@example.test" } }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/* Profile › Account is the one home for sign-in, signing out and deleting the account (01). */
const leave = vi.hoisted(() => vi.fn());
vi.mock("../../data/leave-guard", () => ({ leaveFor: leave }));

describe("Profile › Account", () => {
  it("lets a person sign out of this device", async () => {
    render(<AccountSection />);
    fireEvent.click(screen.getByRole("button", { name: /Sign out of this device/ }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith("/"));
  });

  it("opens the sign-in details", async () => {
    render(<AccountSection />);
    expect(await screen.findByText("Signed in as student@example.test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Sign-in and email/ }));
    expect(clerk.openUserProfile).toHaveBeenCalled();
  });
});
