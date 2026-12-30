import type { Metadata } from "next";
import { ExportLab } from "@/features/spectra/files/export-lab";

export const metadata: Metadata = { title: "Export lab · Spectra" };

/** One small set of works in every format it can leave in, without an account. */
export default function ExportLabPage() {
  return <ExportLab />;
}
