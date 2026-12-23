"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { HOME_PATH } from "@/features/spectra/chat/home-routes";
import { SpectraShell } from "@/features/spectra/pages/spectra-shell";
import { isLibraryTarget } from "@/features/spectra/today/home-route";

export function WorkspaceRoute() {
  const router = useRouter();
  const params = useSearchParams();
  const opens = isLibraryTarget((key) => params.has(key));
  useEffect(() => {
    if (!opens) router.replace(HOME_PATH);
  }, [opens, router]);
  return opens ? <SpectraShell surface="workspace" /> : null;
}
