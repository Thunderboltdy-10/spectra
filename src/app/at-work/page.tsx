import type { Metadata } from "next";
import { DeviceJobsMount } from "@/features/spectra/device-jobs/at-work";

export const metadata: Metadata = { title: "Spectra", robots: { index: false } };

/** What Spectra for desktop opens out of sight when a run needs this computer and no page is open (bridge-app/src/at_work.rs): it does the jobs and shows nothing. */
export default function Page() {
  return <DeviceJobsMount />;
}
