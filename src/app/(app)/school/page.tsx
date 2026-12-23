import { SchoolPage as SchoolSurface } from "@/features/spectra/school/school-page";
import { SchoolMembershipGate } from "@/features/spectra/components/school-membership-gate";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function SchoolPage() {
  return (
    <SchoolMembershipGate>
      <SchoolSurface />
    </SchoolMembershipGate>
  );
}
