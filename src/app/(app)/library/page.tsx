import { Suspense } from "react";
import Loading from "./loading";
import { SpectraShell } from "@/features/spectra/pages/spectra-shell";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function LibraryPage() {
  return (
    <Suspense
      fallback={<Loading />}
    >
      <SpectraShell surface="library" />
    </Suspense>
  );
}
