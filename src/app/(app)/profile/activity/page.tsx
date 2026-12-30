import { ProfileActivity } from "@/features/spectra/profile/profile-activity";
import { ProfileFrame } from "@/features/spectra/profile/profile-frame";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function ProfileActivityPage() {
  return (
    <ProfileFrame current="profile.activity">
      <ProfileActivity />
    </ProfileFrame>
  );
}
