import type { IconName } from "@/components/icons";

/*
 * The profile's tabs, as `?tab=` on /profile: General is the person and their
 * notes, Connections the other places their works live, Analytics what they
 * have made and run. Shared by the server page and the client frame.
 */

export const PROFILE_PAGES = [
  { id: "general", label: "General", icon: "person", description: "What Spectra knows about you, all of it in view and yours to change." },
  { id: "connections", label: "Connections", icon: "link", description: "Link a work with a page or file in another app and edits on either side reach the other." },
  { id: "analytics", label: "Analytics", icon: "analytics", description: "What you made and ran, over the days you choose." },
] as const satisfies ReadonlyArray<{ id: string; label: string; icon: IconName; description: string }>;

export type ProfilePage = (typeof PROFILE_PAGES)[number]["id"];

export function profilePageFromTab(tab: string | string[] | null | undefined): ProfilePage {
  const asked = Array.isArray(tab) ? tab[0] : tab;
  return PROFILE_PAGES.find((page) => page.id === asked)?.id ?? "general";
}

export function profileHref(page: ProfilePage) {
  return page === "general" ? "/profile" : `/profile?tab=${page}`;
}
