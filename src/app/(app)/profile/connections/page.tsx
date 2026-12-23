import { redirect } from "next/navigation";

/* Profile › Connections moved to Connections › Accounts (03). */
export default function ProfileConnectionsPage() {
  redirect("/connections/accounts");
}
