"use client";

import { useSearchParams } from "next/navigation";
import { DevicesPage } from "@/features/spectra/devices/devices-page";

export function ComputersRoute() {
  return <DevicesPage embed={{ mode: "computers", device: useSearchParams().get("device") ?? undefined }} />;
}
