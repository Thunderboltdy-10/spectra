import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { ConnectionsActivity } from "@/features/spectra/connections/connections-activity";

export const dynamic = "force-dynamic";

export default function ConnectionsActivityPage() {
  return (
    <ConnectionsFrame current="connections.activity">
      <ConnectionsActivity />
    </ConnectionsFrame>
  );
}
