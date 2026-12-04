"use client";

import Link from "next/link";
import { useEffect, useMemo, type ReactNode } from "react";
import { StudioNote } from "../../components/studio-note";
import { NETWORK_PERMISSION_FIX } from "../../bridge/network-permission";
import { DeviceCard } from "../device-card";
import { useHub } from "../hub-context";
import { PairingPanel, THIS_COMPUTER_LIFE_KEY } from "../pairing-panel";
import { OfficeSection } from "./office-section";
import { SetUp } from "./computer-parts";

/*
 * Connections › Computers (03): one page, no tabs of its own. This
 * computer's controls first, then every computer's card with its folders,
 * Office on this computer, and the choices every computer shares. What is
 * syncing lives in Activity; a computer's files are Library items.
 */
export function ComputerManage({
  device: wanted,
  permission,
  bridgeMissing,
  notice,
  actions,
  settings,
  aiStatus,
}: {
  /** A computer's cloud id to bring into view. */
  device?: string;
  permission: string;
  bridgeMissing: boolean;
  notice?: string;
  actions: ReactNode;
  settings: ReactNode;
  aiStatus: ReactNode;
}) {
  const hub = useHub();
  const { here, model, now } = hub;
  const devices = useMemo(() => [...(here ? [here] : []), ...model.others], [here, model.others]);
  const leftOut = useMemo(
    () => new Map((hub.local.status?.mounts ?? []).flatMap((mount) => (mount.notIncluded?.length ? [[mount.id, mount.notIncluded] as const] : []))),
    [hub.local.status],
  );
  const waiting = hub.queue.needs.length;
  const found = Boolean(wanted && devices.some((device) => device.id === wanted));

  // Opened for one computer (from the list or a Library banner): show its card.
  useEffect(() => {
    if (!found || !wanted) return;
    const holder = [...document.querySelectorAll<HTMLElement>("[data-device-id]")].find((entry) => entry.dataset.deviceId === wanted);
    (holder?.firstElementChild as HTMLElement | null)?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [found, wanted]);

  return (
    <div className="cx-computer" data-computer-section="overview">
      {actions ? <div className="cx-computer-actions">{actions}</div> : null}
      <p role="status" aria-live="polite" className="hub-notice">
        {notice}
      </p>

      {permission === "denied" && hub.local.reachability !== "connected" ? (
        <StudioNote artifactId="devices" identity="network-denied" role="alert" tone="danger" wide keep="visit">
          <strong>Your browser is blocking Spectra from reaching Spectra for desktop.</strong> {NETWORK_PERMISSION_FIX}
        </StudioNote>
      ) : null}
      <PairingPanel state={hub.pairing} onCancel={hub.cancelPairing} onRetry={hub.connect} />
      {!here ? <SetUp permission={permission} bridgeMissing={bridgeMissing} /> : null}

      {waiting ? (
        <p className="cx-computer-waiting">
          {waiting === 1 ? "1 thing on this computer waits for you." : `${waiting} things on this computer wait for you.`}{" "}
          <Link href="/connections/activity" className="cx-link">
            See them in Activity
          </Link>
        </p>
      ) : null}

      {devices.length ? (
        <section aria-labelledby="hub-computers" className="hub-computers">
          <h2 id="hub-computers" className="hub-heading">
            {devices.length === 1 ? "Your computer" : "Your computers"}
          </h2>
          <div className="hub-computer-grid" data-single={devices.length === 1 || undefined}>
            {devices.map((device) => (
              <div key={device.id ?? "this-computer"} className="contents" data-device-id={device.id} data-wanted={device.id === wanted || undefined}>
                <DeviceCard
                  device={device}
                  now={now}
                  busy={hub.busy}
                  fresh={device.isThisComputer && hub.justPaired}
                  lifeKey={device.isThisComputer ? THIS_COMPUTER_LIFE_KEY : `device:${device.id}`}
                  onAction={(request) => void hub.act(request)}
                  choose={hub.chooseThisMac && (device.sealed || (device.platformLabel === "Mac" && !here)) ? () => hub.chooseThisMac!(device.sealed ? null : device.id) : undefined}
                  onReconnect={device.isThisComputer && !hub.connecting && hub.isAuthenticated ? hub.reconnect : undefined}
                  downloadUrl={hub.local.reachability === "not-running" || device.updateRequired || hub.updateMessage ? hub.downloadUrl : null}
                  backlog={hub.backlog}
                  latestVersion={hub.latestVersion}
                  updateMessage={device.isThisComputer ? hub.updateMessage : undefined}
                  onCloseUpdate={hub.closeUpdateMessage}
                  places={hub.places}
                  leftOut={device.isThisComputer ? leftOut : undefined}
                  onRemove={() => hub.removeDevice(device)}
                />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {here?.live ? (
        <section className="cx-computer-section" data-computer-section="office" aria-labelledby="cx-office-title">
          <h2 id="cx-office-title" className="hub-heading">
            Office on this computer
          </h2>
          <OfficeSection />
        </section>
      ) : null}

      <section className="cx-computer-section" data-computer-section="settings" aria-labelledby="cx-computer-settings">
        <h2 id="cx-computer-settings" className="sr-only">
          How every computer syncs
        </h2>
        {settings}
      </section>

      {here ? (
        <section className="cx-computer-section" data-computer-section="ai" aria-labelledby="cx-computer-ai">
          <h2 id="cx-computer-ai" className="hub-heading">
            Your AI subscriptions
          </h2>
          <div className="cx-computer-ai">
            <p className="cx-quiet">Spectra AI can run on your Codex or Claude plan through Spectra for desktop. Usage shows as the last 5 hours / this week.</p>
            {aiStatus}
          </div>
        </section>
      ) : null}
    </div>
  );
}
