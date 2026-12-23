"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { settingsHref } from "@/features/spectra/app-map";
import { settingsSectionFor } from "@/features/spectra/settings/settings-sections";
import { SettingsApplication } from "@/features/spectra/settings/ui/settings-application";

export function SettingsRoute() {
  const router = useRouter();
  const section = useSearchParams().get("section");
  useEffect(() => {
    if (section) router.replace(settingsHref(settingsSectionFor(section)));
  }, [router, section]);
  return section ? null : <SettingsApplication initialSection="ai" />;
}
