import type { Metadata } from "next";
import { WorkLanding } from "./work-landing";

/** A second landing page, beside the one at /landing: one assignment, followed through its week. */
export const metadata: Metadata = {
  title: "Spectra, your whole assignment in one place",
  description: "Spectra keeps each assignment together: the instructions, your files, your draft and what to do next.",
  robots: { index: false, follow: false },
};

export default function WorkLandingPage() {
  return <WorkLanding />;
}
