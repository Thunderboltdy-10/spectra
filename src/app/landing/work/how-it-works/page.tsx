import type { Metadata } from "next";
import { HowPage } from "./how-page";

/** The page behind "How it works": the things a student does in a week, each to be done on the page. */
export const metadata: Metadata = {
  title: "How Spectra works",
  description: "See what is due, find your notes, study for a test, plan your week and work with friends. Everything on this page can be tried.",
  alternates: { canonical: "https://spectra.ink/landing/work/how-it-works" },
};

export default function HowItWorksPage() {
  return <HowPage />;
}
