"use client";

import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { NETWORK_PERMISSION_FIX } from "../../bridge/network-permission";
import { bridgeReachabilityCopy, bridgeRemovedHere } from "../../bridge/client";
import { BridgeInstallSteps, IntelMacLink } from "../bridge-install-steps";
import { useHub } from "../hub-context";
import type { QueueItem } from "../hub-model";
import type { NeedsYouItem } from "../../sync/needs-you";
import { useLayoutProfile } from "../../shell/layout-profile";

/*
 * Not set up: the band is a bridge being built, and under it the three steps
 * in order, each ticking itself off as it happens.
 */
export function SetUp({ permission, bridgeMissing }: { permission: string; bridgeMissing: boolean }) {
  const hub = useHub();
  const { ownWindow } = useLayoutProfile();
  const { local, platform, downloadUrl, desktop, isAuthenticated, connecting } = hub;
  const removedHere = bridgeRemovedHere();
  const running = local.reachability === "running" || local.discovery.kind === "running";
  const likelyHere =
    platform !== "other" && bridgeMissing
      ? hub.model.others.find((device) => device.online && device.platformLabel === (platform === "macos" ? "Mac" : "Windows"))
      : undefined;
  if (!isAuthenticated)
    return (
      <div className="hub-setup">
        <p className="hub-setup-lede">Sign in to connect this computer.</p>
      </div>
    );
  // A window inside another app can't reach this computer, so it is connected from Spectra's own.
  if (!ownWindow)
    return (
      <div className="hub-setup" data-step="elsewhere">
        <p className="hub-setup-lede">Files on your computers open here as they do in Spectra. To connect another computer, open Spectra in your browser on it.</p>
        <Button asChild variant="ghost" size="sm">
          <a href="/connections/computers" target="_blank" rel="noopener">
            Open Spectra in your browser
          </a>
        </Button>
      </div>
    );
  if (connecting) return null;
  const disconnected = local.discovery.kind === "running" && local.discovery.health.disconnectedHere;
  if (disconnected || (removedHere && local.discovery.kind === "running"))
    return (
      <div className="hub-setup" data-step="again">
        <p className="hub-setup-lede">
          {disconnected
            ? "This computer was disconnected. Spectra for desktop is still running here; connect it again to use its files."
            : "You removed this computer. Spectra for desktop is still running here; connect it again to use its files."}
        </p>
        <Button variant="primary" size="sm" onClick={hub.connect}>
          {removedHere ? "Pair again" : "Connect this computer"}
        </Button>
      </div>
    );
  if (hub.sealed && downloadUrl)
    return (
      <div className="hub-setup" data-step="sealed">
        <p className="hub-setup-lede">
          Safari can&apos;t reach apps on this Mac. Connect it in Spectra&apos;s own app or in Chrome; everything it syncs shows here too.
          {hub.chooseThisMac ? " If this Mac is one of the computers below, say so on its card." : null}
        </p>
        <Button asChild variant="primary" size="sm">
          <a href={downloadUrl} rel="noopener">
            <Icon name="download" size={16} />
            Download for Mac
          </a>
        </Button>
        <IntelMacLink href={downloadUrl} platform={platform} />
      </div>
    );
  if (desktop || !bridgeMissing || !downloadUrl)
    return (
      <div className="hub-setup" data-step="connect">
        <p className="hub-setup-lede">{running ? "Spectra for desktop is running here. Connect it to use this computer's files." : bridgeReachabilityCopy(local.reachability).detail}</p>
        <Button variant="primary" size="sm" onClick={hub.connect}>
          {removedHere ? "Pair again" : "Connect this computer"}
        </Button>
      </div>
    );
  return (
    <div className="hub-setup" data-step="download">
      <div className="hub-setup-head">
        <p className="hub-setup-title">Use the files on this computer in Spectra.</p>
        <p className="hub-setup-lede">Edit them here or in Word: both stay the same, and it works offline.</p>
      </div>
      {likelyHere ? (
        <p className="device-problem-hint" data-likely-here>
          {likelyHere.name} is connected to Spectra. If that&apos;s this computer, this browser can&apos;t reach its Bridge:{" "}
          {permission === "denied" ? NETWORK_PERMISSION_FIX : "allow Spectra to reach apps on this device when the browser asks, then try again."}
        </p>
      ) : null}
      <BridgeInstallSteps platform={platform} />
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant={likelyHere ? "ghost" : "primary"} size="sm">
          <a href={downloadUrl} rel="noopener" onClick={hub.connect}>
            <Icon name="download" size={16} />
            Download for {platform === "macos" ? "Mac" : "Windows"}
          </a>
        </Button>
        <Button variant={likelyHere ? "primary" : "ghost"} size="sm" onClick={hub.reconnect}>
          {likelyHere ? "Try again" : "I already have it"}
        </Button>
        <IntelMacLink href={downloadUrl} platform={platform} />
      </div>
    </div>
  );
}

/** A clash this hub already shows for a file on a computer appears once, as the hub's card. */
export function withoutHubDuplicates(entries: readonly NeedsYouItem[], needs: readonly QueueItem[]) {
  const names = new Set(needs.map((item) => item.title));
  return entries.filter((entry) => {
    if (entry.kind !== "clash") return true;
    const quoted = /^"([^"]+)"/.exec(entry.title)?.[1];
    return !quoted || !names.has(quoted);
  });
}
