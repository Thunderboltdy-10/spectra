"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { PROVIDER_NAME } from "../connectors/cloud-links";
import { openConnectSheet } from "./connect-sheet-store";
import { useSwitchAbility } from "./account-actions";
import { accountNode, type AccountOverview } from "./model";
import { AbilityChip, GlyphTile } from "./parts";
import { IconButton } from "@/components/ui/icon-button";
import { openBeside } from "../panes/pane-drop";

/*
 * Connections › Accounts: every Google, Microsoft and Notion account, in its
 * colour, with what it brings; each opens its own page. Adding one is the
 * last row, so it sits where the next account will. An account also opens
 * beside the page, as a Side tab, to keep the map or the list in view.
 */

export function AccountsList() {
  const overview = useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[] } | undefined;
  const switchAbility = useSwitchAbility();
  if (overview === undefined) return <div className="cx-accounts cx-accounts--ghost" data-life-ghost aria-hidden />;
  return (
    <ul className="cx-accounts" data-spectra-section="accounts">
      {overview.connections.map((account, index) => {
        const node = accountNode(account);
        return (
          <li key={account._id} className="cx-account-row" data-line={node.line} style={{ "--cx-tint": node.tint, "--cx-i": index } as CSSProperties}>
            <Link href={node.href} className="cx-account-row-link" data-pane-link>
              <GlyphTile glyph={node.glyph} tint={node.tint} size={44} />
              <span className="min-w-0 flex-1">
                <span className="cx-account-row-name">{account.nickname}</span>
                <span className="cx-account-row-who">
                  {PROVIDER_NAME[account.provider]} · {account.email ?? account.label}
                </span>
                <span className="cx-account-row-state" data-line={node.line}>
                  {node.sentence}
                </span>
              </span>
              <Icon name="chevronRight" size={16} className="cx-account-row-go" />
            </Link>
            <IconButton
              icon="openSide"
              label="Open beside"
              size="compact"
              className="cx-account-row-beside"
              onClick={() => openBeside({ kind: "page", ref: `side:account:${account._id}`, href: node.href, title: account.nickname, glyph: node.glyph })}
            />
            <div className="cx-node-chips">
              {node.chips.map((chip) => (
                <AbilityChip key={chip.ability} ability={chip.ability} state={chip.state} provider={account.provider} onSwitchOn={() => void switchAbility(account, chip.ability, true)} />
              ))}
            </div>
          </li>
        );
      })}
      <li className="cx-account-row cx-account-row--add">
        <button type="button" className="cx-account-row-link" onClick={() => openConnectSheet({})} data-spectra-target="connections.connect">
          <span className="cx-tile cx-tile--empty" style={{ "--cx-size": "44px" } as CSSProperties} aria-hidden>
            <Icon name="add" size={20} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="cx-account-row-name">Add a connection</span>
            <span className="cx-account-row-who">Google, Microsoft or Notion. Personal and school accounts both work.</span>
          </span>
        </button>
      </li>
    </ul>
  );
}
