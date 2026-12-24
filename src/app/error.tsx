"use client";

import { RouteErrorScreen, type RouteErrorProps } from "@/components/route-error";

/**
 * Server-rendered page failures (Clerk or Convex unavailable while a page
 * loads) never reach the client boundary in Providers; without this file
 * Next shows its unstyled "Application error" page with no way back.
 */
export default function RouteError(props: RouteErrorProps) {
  return <RouteErrorScreen {...props} />;
}
