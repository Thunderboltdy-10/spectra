import type { Metadata } from "next";
import { LandingClient } from "@/app/landing/landing-client";

export const metadata: Metadata = { title: "The first landing page · Spectra" };

/** The landing page Spectra had until December 28, 2026, kept to look back at; like every lab, it is not served in production. */
export default function FirstLandingPage() {
  return <LandingClient />;
}
