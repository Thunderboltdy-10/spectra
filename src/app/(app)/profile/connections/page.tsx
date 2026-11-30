import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/* Profile › Connections moved to Connections › Accounts (03). */
export default function ProfileConnectionsPage() {
  redirect("/connections/accounts");
}
