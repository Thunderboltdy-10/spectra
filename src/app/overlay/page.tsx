import type { Metadata } from "next";
import { OverlayPage } from "@/features/spectra/find/overlay-page";

export const metadata: Metadata = { title: "Spectra" };

/** Spectra for desktop's Ctrl+Space island (bridge-app/src/overlay.rs). */
export default function Page() {
  return <OverlayPage />;
}
