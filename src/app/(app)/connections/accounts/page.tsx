import { redirect } from "next/navigation";

/* Accounts are rows in Connections' one list (03). */
export default function AccountsPage() {
  redirect("/connections");
}
