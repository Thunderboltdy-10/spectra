import { redirect } from "next/navigation";

/** Memory lives on the profile, beside the passport. */
export default function MemoryPage() {
  redirect("/profile");
}
