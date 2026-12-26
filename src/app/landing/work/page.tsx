import type { Metadata } from "next";
import { WorkLanding } from "./work-landing";

/** A second landing page, beside the one at /landing: one piece of work, followed through its week. */
export const metadata: Metadata = {
  title: "Spectra, all your work in one place",
  description: "Spectra keeps each piece of work together: the instructions, your files, your draft and what to do next.",
  robots: { index: false, follow: false },
};

export default function WorkLandingPage() {
  return <WorkLanding />;
}
