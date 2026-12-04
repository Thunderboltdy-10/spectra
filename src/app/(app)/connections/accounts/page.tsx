import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/* Accounts are rows in Connections' one list (03). */
export default function AccountsPage() {
  redirect("/connections");
}
