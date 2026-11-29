import { ProfileAnalytics } from "@/features/spectra/profile/profile-analytics";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";

export const dynamic = "force-dynamic";

export default function ProfileActivityPage() {
  return (
    <ProfileFrame current="profile.activity">
      <ProfileAnalytics />
    </ProfileFrame>
  );
}
