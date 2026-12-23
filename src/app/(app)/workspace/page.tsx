import { Suspense } from "react";
import { WorkspaceRoute } from "./workspace-route";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Without something to open, /workspace was Home; next.config.ts sends those on before a page is served. */
export default function WorkspacePage() {
  return (
    <Suspense fallback={<div className="h-full min-h-0" />}>
      <WorkspaceRoute />
    </Suspense>
  );
}
