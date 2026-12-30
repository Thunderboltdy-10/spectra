"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { clearOfIsland } from "@/components/ui/layers";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ModelPanel, useModelChoice } from "./model-panel";
import { RuntimeLogo } from "./runtime-logo";
import { thinkingLabel } from "./thinking-levels";

/**
 * Who answers a chat, in its header: the maker's mark, and the same menu as the
 * island's. While the one chosen can't be reached it says that Spectra stands
 * in; the choice holds, so there is nothing to press.
 */
export function ModelChip({ threadId }: { threadId: string }) {
  const { provider, label, level, standingIn, unavailable } = useModelChoice(threadId);
  const [open, setOpen] = useState(false);
  const back = useRef<(() => boolean) | null>(null);
  const now = `${label}, ${thinkingLabel(level(provider))}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip label={standingIn ? `${unavailable} Spectra answers here until it's back.` : now}>
        <PopoverTrigger aria-label={standingIn ? `Spectra answers for now. ${unavailable} Change the model` : `${now}. Change the model`} className={cn("runtime-chip", standingIn && "runtime-chip--problem")}>
          <RuntimeLogo provider={provider} size={14} className="shrink-0" />
          {standingIn ? <span className="runtime-chip-name truncate">Spectra answers</span> : null}
          <Icon name="chevronDown" size={14} className="shrink-0 text-[var(--text-tertiary)]" />
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        sheet
        align="end"
        // Over the island's cards, which come by themselves while it is open; still clear of the island.
        layer="composer-dock"
        collisionPadding={clearOfIsland("dropdown", 8)}
        aria-label="Model"
        className="island-menu"
        onEscapeKeyDown={(event) => {
          if (back.current?.()) event.preventDefault();
        }}
      >
        <ModelPanel threadId={threadId} back={back} />
      </PopoverContent>
    </Popover>
  );
}
