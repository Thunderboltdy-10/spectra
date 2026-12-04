import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/* Devices became Connections (03): its old addresses, `?connect=1` and `?tab=` included, land on Computers. */
export default async function Devices({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, entry);
  }
  const rest = query.toString();
  redirect(`/connections/computers${rest ? `?${rest}` : ""}`); // which opens this computer's Manage sheet
}
