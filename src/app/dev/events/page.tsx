import type { Metadata } from "next";
import { EventsLab } from "@/features/spectra/connections/events-lab";

export const metadata: Metadata = { title: "Events lab · Spectra" };

/** Signed test pings for each connection, through the local events Worker and on to Convex. */
export default function EventsLabPage() {
  return <EventsLab />;
}
