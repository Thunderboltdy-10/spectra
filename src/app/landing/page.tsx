import type { Metadata } from "next";
import { WorkLanding } from "./work/work-landing";

export const metadata: Metadata = {
  title: "Spectra, all your work in one place",
  description: "Spectra keeps each piece of work together: the instructions, your files, your draft and what to do next.",
  alternates: { canonical: "https://spectra.ink/" },
};

/** The front page, for someone signed in too: `/` sends them on to Home. */
export default function LandingPage() {
  return <WorkLanding />;
}
