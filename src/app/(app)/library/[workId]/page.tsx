import { Suspense } from "react";
import Loading from "./loading";
import { SpectraShell } from "@/features/spectra/pages/spectra-shell";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Made the first time each address is asked for, then kept until the next release. */
export const generateStaticParams = () => [];

export default async function LibraryWorkPage({
  params,
}: {
  params: Promise<{ workId: string }>;
}) {
  const { workId } = await params;
  return (
    <Suspense
      fallback={<Loading />}
    >
      <SpectraShell surface="library" initialArtifactId={workId} />
    </Suspense>
  );
}
