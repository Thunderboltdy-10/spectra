import { ProfileFrame } from "@/features/spectra/profile/profile-frame";
import { ProfileShell } from "@/features/spectra/profile/profile-shell";
import { MovedTab } from "./moved-tab";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function ProfilePage() {
  return (
    <MovedTab>
      <ProfileFrame current="profile">
        <ProfileShell />
      </ProfileFrame>
    </MovedTab>
  );
}
