"use client";

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useHub } from "./hub-context";

/** Everything that can be added from this computer, in one place. */
export function AddMenu({ children, align = "start" }: { children: ReactNode; align?: "start" | "end" }) {
  const hub = useHub();
  const picking = hub.busy === "add_folder" || hub.busy === "add_files";
  const item = (icon: IconName, title: string, about: string, onSelect: () => void) => (
    <DropdownMenuItem className="items-start py-2" disabled={picking} onSelect={onSelect}>
      <Icon name={icon} size={18} className="mt-0.5 shrink-0" />
      <span className="min-w-0">
        <span className="block font-medium">{title}</span>
        <span className="block text-caption text-[var(--text-secondary)]">{about}</span>
      </span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-72">
        {item("folder", "A folder", "Everything in it, now and later", () => void hub.act({ action: "add_folder" }))}
        {item("document", "Files", "Word, PowerPoint, PDFs and more", () => void hub.act({ action: "add_files" }))}
        {hub.here?.onenote?.available
          ? item("onenote", "A OneNote notebook", "All of it, or the sections and pages you pick", () => hub.openNotebooks())
          : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
