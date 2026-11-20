import type { Metadata } from "next";
import { NotebooksLab } from "@/features/spectra/devices/lab/notebooks-lab";

export const metadata: Metadata = { title: "Notebooks lab · Spectra" };

/** The OneNote notebook picker against a pretend Bridge, in each of its states. */
export default function NotebooksLabPage() {
  return <NotebooksLab />;
}
