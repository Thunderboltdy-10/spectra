"use client";

import { Icon } from "@/components/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import type { ThreadOrder } from "./work-list";

/** By work, or everything by date: the same choice in every list of threads. */
export function OrderMenu({ order, onOrder }: { order: ThreadOrder; onOrder: (order: ThreadOrder) => void }) {
  return (
    <DropdownMenu modal={false}>
      <Tooltip label="How these are sorted" side="right">
        <DropdownMenuTrigger aria-label="How these are sorted" className="rail-chats-button touch-target">
          <Icon name="sort" size={14} />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="start" layer="toast">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={order} onValueChange={(value) => onOrder(value as ThreadOrder)}>
          <DropdownMenuRadioItem value="work">Work</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="date">Date</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
