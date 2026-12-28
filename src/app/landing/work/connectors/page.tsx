import type { Metadata } from "next";
import { ConnectorsPage } from "./connectors-page";

/** Connectors: the apps a student already uses, and what each of them brings to Spectra. */
export const metadata: Metadata = {
  title: "Everything Spectra connects to",
  description: "Google, Microsoft, Notion and ManageBac in Spectra: your files, calendar, tasks and mail in one place, the same in both.",
  alternates: { canonical: "https://spectra.ink/landing/work/connectors" },
};

export default function ConnectorsLandingPage() {
  return <ConnectorsPage />;
}
