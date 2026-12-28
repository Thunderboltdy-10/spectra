import type { Metadata } from "next";
import { headers } from "next/headers";
import { DesktopPage } from "./desktop-page";

/** Spectra for desktop: the files on someone's own computer, in Spectra, and where to download it. */
export const metadata: Metadata = {
  title: "Spectra for desktop",
  description: "The Word, PowerPoint and Excel files on your computer, in Spectra. Change them in either and they stay the same. For Mac and Windows.",
  alternates: { canonical: "https://spectra.ink/landing/work/desktop" },
};

/** The page is drawn for the computer it is opened on from the start. */
export default async function DesktopAppPage() {
  const userAgent = (await headers()).get("user-agent") ?? "";
  return <DesktopPage here={/windows/i.test(userAgent) ? "windows" : "mac"} away={/iphone|ipad|android/i.test(userAgent)} />;
}
