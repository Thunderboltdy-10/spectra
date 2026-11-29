import { redirect } from "next/navigation";

/* Analytics is Profile › Your activity; old links and bookmarks land there. */
export default function AnalyticsPage() {
  redirect("/profile/activity");
}
