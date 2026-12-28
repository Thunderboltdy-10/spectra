"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CODE_AVAILABLE } from "./available";

/** The way to Code while it is only for development: not in the App Map, so nothing else offers it. */
export function CodeRailLink({ collapsed }: { collapsed: boolean }) {
  const current = usePathname()?.startsWith("/code") ?? false;
  if (!CODE_AVAILABLE) return null;
  return (
    <Tooltip label="Code" side="right" disabled={!collapsed} className="flex w-full">
      <Link
        href="/code"
        data-rail-item="code"
        aria-current={current ? "page" : undefined}
        className={cn(
          "relative flex h-9 w-full items-center gap-2.5 rounded-control text-ui font-medium outline-none transition-colors duration-[var(--motion-fast)]",
          "focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]",
          collapsed ? "justify-center px-0" : "px-2.5",
          current ? "spectra-rail-current text-[var(--text-primary)]" : "text-[var(--text-secondary)] hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)]",
        )}
      >
        <Icon name="code" size={18} animate={current} />
        {collapsed ? <span className="sr-only">Code</span> : <span data-sidebar-expanded="">Code</span>}
      </Link>
    </Tooltip>
  );
}
