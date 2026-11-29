import { redirect } from "next/navigation";
import { SettingsApplication } from "@/features/spectra/settings/ui/settings-application";
import { settingsSectionFor } from "@/features/spectra/settings/settings-sections";
import { settingsHref } from "@/features/spectra/app-map";

export const dynamic = "force-dynamic";

/** /settings opens Spectra AI; the old ?section= addresses move to /settings/<id>. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const { section } = await searchParams;
  if (section) redirect(settingsHref(settingsSectionFor(section)));
  return <SettingsApplication initialSection="ai" />;
}
