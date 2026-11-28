import { ConnectionsSection } from "@/features/spectra/connectors/connections-section";
import { ProfileAnalytics } from "@/features/spectra/profile/profile-analytics";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";
import { profilePageFromTab } from "@/features/spectra/profile/profile-pages";
import { ProfileShell } from "@/features/spectra/profile/profile-shell";

export const dynamic = "force-dynamic";

/* General, Connections and Analytics as tabs: /profile, ?tab=connections, ?tab=analytics. */
export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const current = profilePageFromTab((await searchParams).tab);
  return (
    <ProfileFrame current={current}>
      {current === "analytics" ? <ProfileAnalytics /> : current === "connections" ? <ConnectionsSection /> : <ProfileShell />}
    </ProfileFrame>
  );
}
