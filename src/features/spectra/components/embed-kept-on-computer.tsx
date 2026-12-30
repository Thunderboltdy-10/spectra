"use client";

import Link from "next/link";
import { Laptop, RotateCw } from "@/components/icons/glyph-icons";
import { useBridgeAvailability } from "../bridge/availability";
import type { KeptOn } from "../data/api";
import { sealedBrowser } from "../devices/this-mac";
import { keptOnComputerWords } from "./kept-on-words";

/** In place of work whose words live on a computer that isn't in reach: what it is, where, and how to see it. */
export function KeptOnComputer({ kind, kept, onRetry, onOpen }: { kind: string; kept: KeptOn; onRetry: () => void; onOpen?: () => void }) {
  const availability = useBridgeAvailability();
  const words = keptOnComputerWords(kind, kept, availability, sealedBrowser());
  return (
    <div className="work-embed-status work-embed-kept">
      <Laptop className="size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <strong>{words.title}</strong>
        <p>{words.how}</p>
      </div>
      <div className="work-embed-status-actions">
        {words.next === "computers" ? <Link href="/connections/computers">{availability === "not-connected" ? "Connect" : "Computers"}</Link> : null}
        {words.next === "open" && onOpen ? <button type="button" onClick={onOpen}>Open</button> : null}
        {words.again ? (
          <button type="button" onClick={onRetry}>
            <RotateCw className="size-3.5" />
            Try again
          </button>
        ) : null}
      </div>
    </div>
  );
}
