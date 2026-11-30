import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { ConnectionsOverview } from "@/features/spectra/connections/connections-overview";

export const dynamic = "force-dynamic";

export default function ConnectionsPage() {
  return (
    <ConnectionsFrame current="connections">
      <ConnectionsOverview />
    </ConnectionsFrame>
  );
}
