import type { Metadata } from "next";
import { DesktopPage } from "./desktop-page";

/** Spectra for desktop: the files on someone's own computer, in Spectra, and where to download it. */
export const metadata: Metadata = {
  title: "Spectra for desktop",
  description: "The Word, PowerPoint and Excel files on your computer, in Spectra. Change them in either and they stay the same. For Mac and Windows.",
  robots: { index: false, follow: false },
};

export default function DesktopAppPage() {
  return <DesktopPage />;
}
