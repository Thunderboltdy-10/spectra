import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/* Old Devices tabs that have their own Connections page now. */
const MOVED_TABS: Record<string, string> = {
  settings: "/connections/settings",
  activity: "/connections/activity",
};

/* Devices became Connections (03): its old addresses, `?connect=1` and `?tab=` included, land on Computers,
   or on the Connections page a tab moved to. */
export default async function Devices({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, entry);
  }
  const moved = MOVED_TABS[query.get("tab") ?? ""];
  if (moved) query.delete("tab");
  const rest = query.toString();
  redirect(`${moved ?? "/connections/computers"}${rest ? `?${rest}` : ""}`); // Computers opens this computer's Manage sheet
}
