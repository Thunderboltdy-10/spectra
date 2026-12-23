import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { DevicesPage } from "@/features/spectra/devices/devices-page";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

export default function ConnectionsActivityPage() {
  return (
    <ConnectionsFrame current="connections.activity">
      <DevicesPage embed={{ mode: "activity" }} />
    </ConnectionsFrame>
  );
}
