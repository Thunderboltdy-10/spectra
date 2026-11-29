import { ConnectionsSection } from "@/features/spectra/connectors/connections-section";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";

export const dynamic = "force-dynamic";

export default function ProfileConnectionsPage() {
  return (
    <ProfileFrame current="profile.connections">
      <ConnectionsSection />
    </ProfileFrame>
  );
}
