"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { PanelTabs } from "@/components/ui/side-panel";
import { SubPage } from "@/components/ui/sub-page";
import { subPagesOf } from "../app-map";
import { bringFrom, openConnectSheet } from "./connect-sheet-store";
import { SubscriptionStatus } from "../ai/provider-setup";
import { commandTarget } from "@/components/ui/spectra-targets";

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

/** "Add a connection", on every Connections page. */
export const ADD_CONNECTION = {
  id: "add",
  command: "connections.connect",
  icon: "link" as const,
  label: "Add a connection",
  labelPolicy: "always" as const,
  onSelect: () => openConnectSheet({}),
};

/**
 * Add, the same sheet as the Library's (01-map, "New and Add"): find a file
 * by name in every account, or say where it is. Beside "Add a connection",
 * stronger, because adding is what people come to do most.
 */
export function ConnectionsAddButtons() {
  return (
    <div className="cx-overview-actions" role="group" aria-label="Connections commands">
      <button type="button" className="cx-cta" onClick={() => openConnectSheet({})} {...commandTarget("connections.connect")}>
        <Icon name="link" size={15} />
        Add a connection
      </button>
      <button type="button" className="cx-cta" data-strong onClick={() => bringFrom({})}>
        <Icon name="upload" size={15} />
        Add
      </button>
    </div>
  );
}

export const ADD_FILES = {
  id: "add-files",
  icon: "upload" as const,
  label: "Add",
  labelPolicy: "always" as const,
  pinned: true,
  onSelect: () => bringFrom({}),
  render: () => (
    <Button variant="primary" size="sm" className="cx-add-files" onClick={() => bringFrom({})}>
      <Icon name="upload" size={15} />
      Add
    </Button>
  ),
};

export function ConnectionsFrame({ current, children }: { current: ConnectionsPage; children: ReactNode }) {
  const index = Math.max(0, CONNECTIONS_PAGES.findIndex((entry) => entry.id === current));
  return (
    <div className="spectra-wave-y spectra-page-scroll relative isolate h-full min-h-0 flex-1 overflow-y-auto" data-spectra-app-surface="true" data-connections-page>
      <PageBody className="connections-body">
        {/* On Overview the two sit at the top of the map instead (ConnectionsOverview). */}
        <PageHeader
          title="Connections"
          lifeKey="Connections"
          commands={current === "connections" ? [] : [ADD_CONNECTION, ADD_FILES]}
          barLabel="Connections commands"
          accessory={<SubscriptionStatus />}
        />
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
