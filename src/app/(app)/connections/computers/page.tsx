import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { DevicesPage } from "@/features/spectra/devices/devices-page";

export const dynamic = "force-dynamic";

/* Every computer on one page under the Connections tabs (03); `?device=` brings one into view. */
export default async function ComputersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { device } = await searchParams;
  return (
    <ConnectionsFrame current="devices">
      <DevicesPage embed={{ mode: "computers", device: typeof device === "string" ? device : undefined }} />
    </ConnectionsFrame>
  );
}
