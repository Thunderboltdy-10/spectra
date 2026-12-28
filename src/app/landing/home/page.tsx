import type { Metadata } from "next";
import { HomePicture } from "./home-picture";

/** The Home shown beside the sign-in form (src/components/auth/auth-home.tsx), in a frame: never a page to visit. */
export const metadata: Metadata = { title: "Home in Spectra", robots: { index: false, follow: false } };

export default async function HomePicturePage({ searchParams }: { searchParams: Promise<{ as?: string }> }) {
  const { as } = await searchParams;
  return <HomePicture as={as === "teacher" || as === "joining" ? as : "student"} />;
}
