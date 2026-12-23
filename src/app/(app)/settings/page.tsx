import { SettingsRoute } from "./settings-route";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** /settings opens Spectra AI; the old ?section= addresses move to /settings/<id>. */
export default function SettingsPage() {
  return <SettingsRoute />;
}
