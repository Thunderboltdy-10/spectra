"use client";

import { useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { allowBridgeFind, findOnBridge } from "../bridge/client";
import { useBridgeHealth } from "../bridge/use-bridge";

/*
 * Whether adding something looks through this computer's own folders by name.
 * It is this computer's setting, kept on it, so it only shows here; switching
 * it on asks in a window of the computer itself.
 */
export function FindHereChoice() {
  const bridge = useBridgeHealth();
  const connected = bridge.state === "connected";
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!connected) return;
    let live = true;
    // An app too old to look has nothing to switch.
    findOnBridge("", []).then((answer) => live && setOn(answer.allowed), () => live && setOn(null));
    return () => {
      live = false;
    };
  }, [connected]);
  if (!connected || on === null) return null;
  const change = async (next: boolean) => {
    setBusy(true);
    try {
      setOn(await allowBridgeFind(next));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="find-here" className="device-slip">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="find-here" className="device-slip-heading">
            Search this computer when you add something
          </h2>
          <p className="device-slip-about">
            {on
              ? "Add finds files in your own folders by name. The list of names stays on this computer; a file only goes to Spectra when you add it."
              : "Add looks in your connected accounts only. Files on this computer are picked by hand."}
          </p>
        </div>
        <Switch aria-label="Search this computer when you add something" checked={on} disabled={busy} onCheckedChange={(next) => void change(next)} />
      </div>
    </section>
  );
}
