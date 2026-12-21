import type { Metadata } from "next";
import { WorkLab } from "@/features/spectra/work/work-lab";

export const metadata: Metadata = { title: "Work · Spectra" };

/** Synthetic work to continue, and the assistants connected to it (docs/MCP.md, the first experiment). */
export default function WorkLabPage() {
  return <WorkLab />;
}
