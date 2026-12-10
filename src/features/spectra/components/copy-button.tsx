"use client";

import { useEffect, useRef, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";

/**
 * Copies some text and says so: the glyph turns to a tick for a moment.
 * Used under replies and on code blocks, the way people expect from any chat.
 */
export function CopyButton({ text, label = "Copy", className }: { text: () => string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <IconButton
      icon={copied ? "check" : "copy"}
      label={copied ? "Copied" : label}
      size="compact"
      className={cn(copied && "text-[var(--text-primary)]", className)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text());
        } catch {
          return;
        }
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), 1600);
      }}
    />
  );
}
