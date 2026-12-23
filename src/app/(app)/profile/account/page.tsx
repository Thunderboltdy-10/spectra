import { AccountSection } from "@/features/spectra/profile/account-section";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function ProfileAccountPage() {
  return (
    <ProfileFrame current="profile.account">
      <AccountSection />
    </ProfileFrame>
  );
}
