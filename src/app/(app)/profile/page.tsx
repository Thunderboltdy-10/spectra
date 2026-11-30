import { redirect } from "next/navigation";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";
import { ProfileShell } from "@/features/spectra/profile/profile-shell";

export const dynamic = "force-dynamic";

/* Old tab addresses (`?tab=analytics`) land on their sub-pages (01, "Old addresses"). */
const OLD_TABS: Record<string, string> = { analytics: "/profile/activity", connections: "/connections/accounts", account: "/profile/account" };

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const tab = (await searchParams).tab;
  const asked = Array.isArray(tab) ? tab[0] : tab;
  if (asked && OLD_TABS[asked]) redirect(OLD_TABS[asked]);
  return (
    <ProfileFrame current="profile">
      <ProfileShell />
    </ProfileFrame>
  );
}
