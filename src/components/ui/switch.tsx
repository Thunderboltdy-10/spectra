"use client";

import { commandTarget } from "./spectra-targets";
import * as React from "react";
import * as SwitchPrimitives from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitives.Root> & {
    /** The command or setting this switch changes: the AI's performer presses it (data-spectra-target). */
    command?: string;
  }
>(({ className, command, ...props }, ref) => (
  <SwitchPrimitives.Root
    {...commandTarget(command)}
    className={cn(
      "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-[var(--bg-tertiary)] transition-colors duration-[var(--motion-base)] data-[state=checked]:bg-[var(--accent)]",
      className,
    )}
    {...props}
    ref={ref}
  >
    <SwitchPrimitives.Thumb
      className={cn(
        // The knob slides on a spring and overshoots a little (MOTION.md, Toggles).
        "pointer-events-none block h-4 w-4 rounded-full bg-white shadow transition-transform duration-[var(--motion-spring)] ease-[var(--ease-spring)] data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0",
      )}
    />
  </SwitchPrimitives.Root>
));
Switch.displayName = SwitchPrimitives.Root.displayName;

export { Switch };
