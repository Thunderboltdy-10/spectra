import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { ConnectionsOverview } from "@/features/spectra/connections/connections-overview";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function ConnectionsPage() {
  return (
    <ConnectionsFrame current="connections">
      <ConnectionsOverview />
    </ConnectionsFrame>
  );
}
