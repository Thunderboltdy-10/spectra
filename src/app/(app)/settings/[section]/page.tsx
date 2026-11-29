import { redirect } from "next/navigation";
import { SettingsApplication } from "@/features/spectra/settings/ui/settings-application";
import { isSettingsSection, settingsSectionFor } from "@/features/spectra/settings/settings-sections";
import { settingsHref } from "@/features/spectra/app-map";

export const dynamic = "force-dynamic";

/** One settings section at its own address; a moved section's old name redirects. */
export default async function SettingsSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!isSettingsSection(section)) redirect(settingsHref(settingsSectionFor(section)));
  return <SettingsApplication initialSection={section} />;
}
