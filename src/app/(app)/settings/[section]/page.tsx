import { redirect } from "next/navigation";
import { SettingsApplication } from "@/features/spectra/settings/ui/settings-application";
import { SETTINGS_SECTIONS, isSettingsSection, settingsSectionFor } from "@/features/spectra/settings/settings-sections";
import { settingsHref } from "@/features/spectra/app-map";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export const generateStaticParams = () => SETTINGS_SECTIONS.map(({ id }) => ({ section: id }));

/** One settings section at its own address; a moved section's old name redirects. */
export default async function SettingsSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!isSettingsSection(section)) redirect(settingsHref(settingsSectionFor(section)));
  return <SettingsApplication initialSection={section} />;
}
