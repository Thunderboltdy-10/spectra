"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { AccountSettings } from "./account-row";
import { SchoolSettings } from "./school-connection";
import { PROVIDER_NAME, type Ability, type CloudProvider } from "../connectors/cloud-links";
import { bringFrom, openConnectSheet } from "./connect-sheet-store";
import { accountNode, computerNode, connectionHref, schoolNode, abilityWord, type AccountOverview, type ComputerSource, type LineState, type SchoolCard } from "./model";
import { GlyphTile } from "./parts";
import { RuntimeLogo } from "../ai/runtime-logo";
import { AssistantSettings, HOSTS, useAssistantAddress, useAssistantGrants } from "./assistant-connection";

/*
 * Connections › "Your connections" (03): every computer, account and the
 * school as one list, each with what it brings and how it is. An account
 * opens in its own row (there is no page per account; `?account=` opens
 * one, `?open=school` the school); a computer opens on Computers. Providers
 * not connected yet sit at the end with Connect, which opens the Connect
 * sheet. Read from the right: how it is, at the edge; what opens it; and Add,
 * which opens the Add sheet on that computer or account.
 */

const STATE_WORD: Record<LineState, string> = {
  synced: "In sync",
  syncing: "Syncing",
  waiting: "Waiting",
  "needs-you": "Needs you",
  paused: "Paused",
  "no-access": "Signed out",
  unused: "Nothing in use yet",
};

const PROVIDERS: readonly CloudProvider[] = ["google", "microsoft", "notion"];
const OFFERS: Record<CloudProvider, string> = {
  google: "Drive files you pick, Calendar, sending from Gmail, Tasks",
  microsoft: "OneDrive, Outlook mail and calendar, To Do",
  notion: "Pages, synced both ways",
};

/** What an account brings, in a few words. */
function brings(account: AccountOverview) {
  const on = (Object.entries(account.abilities) as Array<[Ability, string]>)
    .filter(([ability, state]) => state === "on" && (account.provider !== "notion" || ability === "files"))
    .map(([ability]) => abilityWord(account.provider, ability));
  if (!on.length) return "Nothing switched on yet";
  return on.length === 1 ? on[0]! : `${on.slice(0, -1).join(", ")} and ${on.at(-1)}`;
}

export function YourConnections({
  computers,
  accounts,
  school,
}: {
  computers: ComputerSource[];
  accounts: AccountOverview[];
  school: SchoolCard | null | undefined;
}) {
  const asked = useSearchParams().get("open");
  const [open, setOpen] = useState<string | null>(asked);
  useEffect(() => {
    if (asked) setOpen(asked);
  }, [asked]);
  const missing = PROVIDERS.filter((provider) => !accounts.some((account) => account.provider === provider));
  const address = useAssistantAddress();
  const grantsOf = useAssistantGrants();
  let index = 0;
  return (
    <section className="cx-list-section" aria-labelledby="cx-list-title" data-spectra-section="your-connections">
      <h2 id="cx-list-title" className="cx-heading">
        Your connections
      </h2>
      <ul className="cx-list">
        {!computers.length ? (
          <Row
            index={index++}
            glyph="computer"
            tint="var(--accent-cyan)"
            name="This computer"
            detail="Folders and Office files, synced both ways"
            state="unused"
            stateWord="Not connected"
            action={{ label: "Connect", primary: true, href: "/connections/computers?connect=1" }}
          />
        ) : null}
        {computers.map((computer) => {
          const node = computerNode(computer);
          return (
            <Row
              key={computer.key}
              index={index++}
              glyph="computer"
              tint={node.tint}
              name={computer.name}
              detail={node.detail ?? ""}
              state={node.line}
              title={node.sentence}
              add={() => bringFrom({ sourceKey: computer.key })}
              action={{ label: "Open", href: connectionHref(computer.key) }}
            />
          );
        })}
        {accounts.map((account) => (
          <AccountRow
            key={account._id}
            index={index++}
            account={account}
            open={open === account._id}
            onToggle={() => setOpen((current) => (current === account._id ? null : account._id))}
          />
        ))}
        {school ? (
          <SchoolRow
            index={index++}
            school={school}
            open={open === "school"}
            onToggle={() => setOpen((current) => (current === "school" ? null : "school"))}
          />
        ) : null}
        {address
          ? HOSTS.map((host) => {
              const grants = grantsOf(host.name);
              const shown = open === host.name;
              const toggle = () => setOpen((current) => (current === host.name ? null : host.name));
              return (
                <li key={host.name} className="cx-list-item" data-open={shown || undefined} data-line={grants.length ? "synced" : "unused"} style={{ "--cx-i": index++ } as CSSProperties}>
                  <div className="cx-list-row cx-list-head">
                    <button type="button" className="cx-list-toggle" aria-expanded={shown} aria-controls={`cx-row-${host.name}`} onClick={toggle}>
                      <span className="cx-tile" style={{ "--cx-size": "36px" } as CSSProperties} aria-hidden>
                        <RuntimeLogo provider={host.logo} size={24} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="cx-list-name">{host.name}</span>
                        <span className="cx-list-detail">Opens Spectra beside your chats, and works in it for you</span>
                      </span>
                    </button>
                    <Acts
                      act={
                        grants.length || shown ? null : (
                          <Button variant="secondary" size="sm" onClick={toggle}>
                            Connect
                          </Button>
                        )
                      }
                    />
                    <State line={grants.length ? "synced" : "unused"} word={grants.length ? "Connected" : "Not connected"} />
                    <Icon name="chevronDown" size={16} className="cx-list-chevron" aria-hidden />
                  </div>
                  {shown ? (
                    <div id={`cx-row-${host.name}`}>
                      <AssistantSettings host={host} address={address} grants={grants} />
                    </div>
                  ) : null}
                </li>
              );
            })
          : null}
        {missing.map((provider) => (
          <Row
            key={provider}
            index={index++}
            glyph={provider}
            tint="var(--text-tertiary)"
            name={PROVIDER_NAME[provider]}
            detail={OFFERS[provider]}
            state="unused"
            stateWord="Not connected"
            quiet
            action={{ label: "Connect", run: () => openConnectSheet({ provider }) }}
          />
        ))}
      </ul>
    </section>
  );
}

function Row({
  index,
  glyph,
  tint,
  name,
  detail,
  state,
  stateWord,
  title,
  quiet,
  add,
  action,
}: {
  index: number;
  glyph: Parameters<typeof GlyphTile>[0]["glyph"];
  tint: string;
  name: string;
  detail: string;
  state: LineState;
  stateWord?: string;
  title?: string;
  quiet?: boolean;
  /** Opens the Add sheet on this one. */
  add?: () => void;
  action: { label: string; primary?: boolean; href?: string; run?: () => void };
}) {
  return (
    <li className="cx-list-row" data-line={state} data-quiet={quiet || undefined} style={{ "--cx-tint": tint, "--cx-i": index } as CSSProperties}>
      <GlyphTile glyph={glyph} tint={tint} size={36} />
      <span className="min-w-0 flex-1">
        <span className="cx-list-name">{name}</span>
        <span className="cx-list-detail">{detail}</span>
      </span>
      <Acts
        add={add ? <AddHere name={name} onAdd={add} /> : null}
        act={
          action.href ? (
            <Button asChild variant={action.primary ? "primary" : "secondary"} size="sm">
              <Link href={action.href}>{action.label}</Link>
            </Button>
          ) : (
            <Button variant={action.primary ? "primary" : "secondary"} size="sm" onClick={action.run}>
              {action.label}
            </Button>
          )
        }
      />
      <State line={state} word={stateWord ?? STATE_WORD[state]} title={title} />
      {/* Where an account's row has its chevron, so every state lines up at the edge. */}
      <span className="cx-list-chevron-room" aria-hidden />
    </li>
  );
}

function State({ line, word, title }: { line: LineState; word: string; title?: string }) {
  return (
    <span className="cx-list-state" data-line={line} title={title}>
      <span className="cx-list-dot" aria-hidden />
      {word}
    </span>
  );
}

/**
 * The right of a row, in columns every row keeps whether it has them or not:
 * Add, then Open or Connect, so each sits under the one above it.
 */
function Acts({ add, act }: { add?: ReactNode; act?: ReactNode }) {
  return (
    <span className="cx-list-acts">
      <span className="cx-list-slot" data-slot="add">
        {add}
      </span>
      <span className="cx-list-slot" data-slot="act">
        {act}
      </span>
    </span>
  );
}

/** A row's Add: the Add sheet, on this computer or account. */
function AddHere({ name, onAdd }: { name: string; onAdd: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="cx-add-here" aria-label={`Add from ${name}`} onClick={onAdd}>
      <Icon name="upload" size={14} />
      Add
    </Button>
  );
}

function AccountRow({ index, account, open, onToggle }: { index: number; account: AccountOverview; open: boolean; onToggle: () => void }) {
  const node = accountNode(account);
  const row = useRef<HTMLLIElement>(null);
  // Arriving with ?account= (from the map, Library or a notice) brings the row into view.
  useEffect(() => {
    if (open) row.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);
  // Files from this account come in from its row, without opening it.
  const canAdd = account.state === "active" && account.abilities.files === "on";
  return (
    <li ref={row} className="cx-list-item" data-open={open || undefined} data-line={node.line} style={{ "--cx-tint": node.tint, "--cx-i": index } as CSSProperties}>
      <div className="cx-list-row cx-list-head">
        <button type="button" className="cx-list-toggle" aria-expanded={open} aria-controls={`cx-row-${account._id}`} onClick={onToggle}>
          <GlyphTile glyph={node.glyph} tint={node.tint} size={36} />
          <span className="min-w-0 flex-1">
            <span className="cx-list-name">{account.nickname}</span>
            <span className="cx-list-detail">{`${PROVIDER_NAME[account.provider]}: ${brings(account)}`}</span>
          </span>
        </button>
        <Acts add={canAdd ? <AddHere name={account.nickname} onAdd={() => bringFrom({ sourceKey: `cloud:${account._id}` })} /> : null} />
        <State line={node.line} word={STATE_WORD[node.line]} title={node.sentence} />
        <Icon name="chevronDown" size={16} className="cx-list-chevron" aria-hidden />
      </div>
      {open ? (
        <div id={`cx-row-${account._id}`}>
          <AccountSettings account={account} onGone={onToggle} />
        </div>
      ) : null}
    </li>
  );
}

function SchoolRow({ index, school, open, onToggle }: { index: number; school: SchoolCard; open: boolean; onToggle: () => void }) {
  const node = schoolNode(school);
  return (
    <li className="cx-list-item" data-open={open || undefined} data-line={node.line} style={{ "--cx-tint": node.tint, "--cx-i": index } as CSSProperties}>
      <div className="cx-list-row cx-list-head">
        <button type="button" className="cx-list-toggle" aria-expanded={open} aria-controls="cx-row-school" onClick={onToggle}>
          <GlyphTile glyph="school" tint={node.tint} size={36} />
          <span className="min-w-0 flex-1">
            <span className="cx-list-name">School</span>
            <span className="cx-list-detail">ManageBac classes, tasks and lessons, connected by your school</span>
          </span>
        </button>
        <Acts />
        <State line={node.line} word={STATE_WORD[node.line]} title={node.sentence} />
        <Icon name="chevronDown" size={16} className="cx-list-chevron" aria-hidden />
      </div>
      {open ? (
        <div id="cx-row-school">
          <SchoolSettings card={school} />
        </div>
      ) : null}
    </li>
  );
}
