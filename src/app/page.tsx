import type { Metadata } from "next";
import { LandingClient } from "./landing/landing-client";
import { SignedInContinue } from "@/components/signed-in-continue";

export const dynamic = "force-static";

const title = "Spectra — The AI Workspace for Students & Schools";
const description =
  "Bring your classes, notes, files and deadlines together. Spectra is an AI-powered educational workspace that understands your schoolwork and helps you study.";
const homepageUrl = "https://spectra.ink/";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: homepageUrl },
  openGraph: {
    title,
    description,
    url: homepageUrl,
    siteName: "Spectra",
    type: "website",
  },
};

/** The same page for every visitor. Signed-in people go on to Home: the proxy sends them before it is served, or this page once it knows. */
export default function HomePage() {
  return (
    <>
      <SignedInContinue to="/workspace" keepQuery />
      <LandingClient />
    </>
  );
}
