import { SchoolMembershipGate } from "@/features/spectra/components/school-membership-gate";
import { AnalyticsShell } from "@/features/spectra/pages/analytics-shell";

/* The profile's Analytics tab: school data, so it waits for a current membership. */
export function ProfileAnalytics() {
  return (
    <SchoolMembershipGate inline>
      <AnalyticsShell />
    </SchoolMembershipGate>
  );
}
