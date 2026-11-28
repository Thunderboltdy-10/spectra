import { redirect } from "next/navigation";

/* Analytics moved under the profile; old links and bookmarks land there. */
export default function AnalyticsPage() {
  redirect("/profile?tab=analytics");
}
