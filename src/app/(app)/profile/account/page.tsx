import { AccountSection } from "@/features/spectra/profile/account-section";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";

export const dynamic = "force-dynamic";

export default function ProfileAccountPage() {
  return (
    <ProfileFrame current="profile.account">
      <AccountSection />
    </ProfileFrame>
  );
}
