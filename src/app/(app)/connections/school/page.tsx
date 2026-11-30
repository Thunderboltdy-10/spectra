import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { SchoolConnection } from "@/features/spectra/connections/school-connection";

export const dynamic = "force-dynamic";

export default function ConnectionsSchoolPage() {
  return (
    <ConnectionsFrame current="connections.school">
      <SchoolConnection />
    </ConnectionsFrame>
  );
}
