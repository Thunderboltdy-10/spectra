import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { AccountPage } from "@/features/spectra/connections/account-page";

export const dynamic = "force-dynamic";

export default async function ConnectionAccountPage({ params }: { params: Promise<{ connectionId: string }> }) {
  const { connectionId } = await params;
  return (
    <ConnectionsFrame current="connections.accounts">
      <AccountPage connectionId={connectionId} />
    </ConnectionsFrame>
  );
}
