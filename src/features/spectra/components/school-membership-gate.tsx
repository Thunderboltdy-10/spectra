"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { School } from "@/components/icons/glyph-icons";
import { Button } from "@/components/ui/button";
import { useSession } from "../data/use-session";
import { ProductEmptyState } from "./product-state";

/**
 * School readers, for an account with a current membership. The session the
 * shell already holds says so; until it answers, an account this browser has
 * opened before sees its page at once. What a page shows is refused by the
 * server without a membership, whatever is drawn here. `inline` when a page
 * frame already holds the main landmark.
 */
export function SchoolMembershipGate({ children, inline = false }: { children: ReactNode; inline?: boolean }) {
  const session = useSession();
  if (!session || session.catalog) return children;
  const Holder = inline ? "div" : "main";
  return (
    <Holder className="grid h-full min-h-0 place-items-center overflow-y-auto px-6 py-12">
      <ProductEmptyState
        icon={School}
        title="Join your school to view school data"
        detail="You are signed in. Accept your school invitation to view school records and integrations."
        action={
          <Button variant="primary" size="sm" asChild>
            <Link href="/join">Open invitation</Link>
          </Button>
        }
      />
    </Holder>
  );
}
