import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { DevicesPage } from "@/features/spectra/devices/devices-page";

export const dynamic = "force-dynamic";

export default function ConnectionsSettingsPage() {
  return (
    <ConnectionsFrame current="connections.settings">
      <DevicesPage embed={{ mode: "settings" }} />
    </ConnectionsFrame>
  );
}
