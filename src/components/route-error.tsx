"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ErrorScreen } from "@/components/global-error-boundary";

export type RouteErrorProps = { error: Error & { digest?: string }; retry: () => void };

/** A page that failed to load or draw. `inPage`: only the page's own area, with the rail still around it. */
export function RouteErrorScreen({ error, retry, inPage = false }: RouteErrorProps & { inPage?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    console.error("[RouteError]", error.digest ?? "", error);
  }, [error]);
  return (
    <ErrorScreen
      inPage={inPage}
      error={error}
      onRetry={() =>
        // A server failure only clears once the segment is fetched again.
        startTransition(() => {
          router.refresh();
          retry();
        })
      }
    />
  );
}
