"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { IconName } from "@/components/icons";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { PanelTabs } from "@/components/ui/side-panel";
import { SubPage } from "@/components/ui/sub-page";
import { subPagesOf } from "../app-map";
import { openConnectSheet } from "./connect-sheet-store";
import { SubscriptionStatus } from "../ai/provider-setup";

/*
 * Connections' frame (03): one header, its sub-pages as tabs (each an
 * address), and the sub-page under them. Computers renders Devices' own
 * page inside the same tabs, so moving between them never changes the frame.
 */

const LOOK: Record<string, { icon: IconName }> = {
  connections: { icon: "devices" },
  devices: { icon: "computer" },
  "connections.accounts": { icon: "people" },
  "connections.school": { icon: "school" },
  "connections.activity": { icon: "activity" },
  "connections.settings": { icon: "settings" },
};

export const CONNECTIONS_PAGES = subPagesOf("connections").map((page) => ({ ...page, ...(LOOK[page.id] ?? LOOK.connections) }));
export type ConnectionsPage = (typeof CONNECTIONS_PAGES)[number]["id"];

export function ConnectionsTabs({ current }: { current: ConnectionsPage }) {
  const router = useRouter();
  return (
    <PanelTabs
      label="Connections pages"
      tabs={CONNECTIONS_PAGES}
      value={current}
      onChange={(id) => {
        const next = CONNECTIONS_PAGES.find((entry) => entry.id === id);
        if (next && next.id !== current) router.push(next.href, { scroll: false });
      }}
      className="connections-tabs"
    />
  );
}

/** "Add a connection", the header's one command on every Connections page. */
export const ADD_CONNECTION = {
  id: "add",
  command: "connections.connect",
  icon: "add" as const,
  label: "Add a connection",
  labelPolicy: "always" as const,
  onSelect: () => openConnectSheet({}),
};

export function ConnectionsFrame({ current, children }: { current: ConnectionsPage; children: ReactNode }) {
  const index = Math.max(0, CONNECTIONS_PAGES.findIndex((entry) => entry.id === current));
  return (
    <div className="spectra-wave-y spectra-page-scroll relative isolate h-full min-h-0 flex-1 overflow-y-auto" data-spectra-app-surface="true" data-connections-page>
      <PageBody className="connections-body">
        <PageHeader title="Connections" lifeKey="Connections" commands={[ADD_CONNECTION]} barLabel="Connections commands" accessory={<SubscriptionStatus />} />
        <ConnectionsTabs current={current} />
        <SubPage
          group="connections"
          id={current}
          order={index}
          className="connections-sub"
          data-spectra-section={current === "connections" ? "map" : current.split(".").pop()}
        >
          {children}
        </SubPage>
      </PageBody>
    </div>
  );
}
