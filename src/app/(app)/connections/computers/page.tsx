import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { ComputersRoute } from "./computers-route";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/* Every computer on one page under the Connections tabs (03); `?device=` brings one into view. */
export default function ComputersPage() {
  return (
    <ConnectionsFrame current="devices">
      <ComputersRoute />
    </ConnectionsFrame>
  );
}
