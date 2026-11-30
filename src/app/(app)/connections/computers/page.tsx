import { ConnectionsTabs } from "@/features/spectra/connections/connections-frame";
import { DevicesPage } from "@/features/spectra/devices/devices-page";

export const dynamic = "force-dynamic";

/* A computer's page keeps everything Devices had (03), under the Connections tabs. */
export default function ComputersPage() {
  return <DevicesPage embed={{ title: "Connections", tabs: <ConnectionsTabs current="devices" /> }} />;
}
