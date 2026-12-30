import { SchoolMembershipGate } from "@/features/spectra/components/school-membership-gate";
import { ActivityPage } from "./activity-page";

/* The profile's activity: works belong to a school, so it waits for a current membership. */
export function ProfileActivity() {
  return (
    <SchoolMembershipGate inline>
      <ActivityPage />
    </SchoolMembershipGate>
  );
}
