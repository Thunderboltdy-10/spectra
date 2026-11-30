import { ConnectionsFrame } from "@/features/spectra/connections/connections-frame";
import { AccountsList } from "@/features/spectra/connections/accounts-list";

export const dynamic = "force-dynamic";

export default function AccountsPage() {
  return (
    <ConnectionsFrame current="connections.accounts">
      <AccountsList />
    </ConnectionsFrame>
  );
}
