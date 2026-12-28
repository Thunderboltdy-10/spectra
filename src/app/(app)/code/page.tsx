import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CODE_AVAILABLE } from "@/features/spectra/code/projects/available";
import { CodePage } from "@/features/spectra/code/projects/code-page";

/* The page is the same file for everyone: what is in it is read from this computer, in the browser. */
export const dynamic = "force-static";

export default function CodeRoute() {
  if (!CODE_AVAILABLE) notFound();
  return (
    <Suspense>
      <CodePage />
    </Suspense>
  );
}
