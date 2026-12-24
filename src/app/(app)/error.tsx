"use client";

import { RouteErrorScreen, type RouteErrorProps } from "@/components/route-error";

/** One page failing leaves the rail, the open tabs and the other pages where they are. */
export default function AppPageError(props: RouteErrorProps) {
  return <RouteErrorScreen {...props} inPage />;
}
