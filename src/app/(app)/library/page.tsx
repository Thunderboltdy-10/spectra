import { Suspense } from "react";
import Loading from "./loading";
import { SpectraShell } from "@/features/spectra/pages/spectra-shell";

export const dynamic = "force-dynamic";

export default function LibraryPage() {
  return (
    <Suspense
      fallback={<Loading />}
    >
      <SpectraShell surface="library" />
    </Suspense>
  );
}
