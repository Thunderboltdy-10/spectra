import type { IconName } from "@/components/icons";
import { subPagesOf } from "../app-map";

/*
 * The profile's sub-pages, from the App Map (01, "Profile"): Passport at
 * /profile, Your activity and Account each at their own address.
 * Shared by the server pages and the client frame.
 */

const LOOK: Record<string, { icon: IconName; description: string }> = {
  profile: { icon: "person", description: "What Spectra knows about you, all of it in view and yours to change." },
  "profile.activity": { icon: "analytics", description: "The tokens you used, what came of them, and when you were here." },
  "profile.account": { icon: "people", description: "Your sign-in and email, signing out, and deleting your account." },
};

export const PROFILE_PAGES = subPagesOf("profile").map((page) => ({ ...page, ...(LOOK[page.id] ?? LOOK.profile) }));

export type ProfilePage = (typeof PROFILE_PAGES)[number]["id"];
