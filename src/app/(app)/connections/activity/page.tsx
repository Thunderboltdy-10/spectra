import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { DevicesPage } from "@/features/spectra/devices/devices-page";

export const dynamic = "force-dynamic";

export default function ConnectionsActivityPage() {
  return (
    <ConnectionsFrame current="connections.activity">
      <DevicesPage embed={{ mode: "activity" }} />
    </ConnectionsFrame>
  );
}
