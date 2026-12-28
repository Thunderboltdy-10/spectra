import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { OS_COOKIE, osFor } from "../outside/os";
import { DesktopPage } from "./desktop-page";

/** Spectra for desktop: the files on someone's own computer, in Spectra, and where to download it. */
export const metadata: Metadata = {
  title: "Spectra for desktop",
  description: "The Word, PowerPoint and Excel files on your computer, in Spectra. Change them in either and they stay the same. For Mac and Windows.",
  alternates: { canonical: "https://spectra.ink/landing/work/desktop" },
};

/** The page is drawn for the computer it is opened on, or the one they picked, from the start. */
export default async function DesktopAppPage() {
  const [kept, sent] = await Promise.all([cookies(), headers()]);
  const userAgent = sent.get("user-agent") ?? "";
  return <DesktopPage here={osFor(kept.get(OS_COOKIE)?.value, userAgent)} away={/iphone|ipad|android/i.test(userAgent)} />;
}
