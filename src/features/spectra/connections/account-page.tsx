"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { PROVIDER_NAME, type Ability, type ConnectionColour } from "../connectors/cloud-links";
import { plainFailure, reconnect, useSwitchAbility } from "./account-actions";
import { ABILITY_LOOK, PROVIDER_GLYPH, abilityWord, accountLine, accountSentence, hueOf, plural, type AccountOverview } from "./model";
import { ColourSwatches, GlyphTile } from "./parts";

/*
 * One account (03, "Each account"): its name and colour, what Spectra uses
 * from it (one switch per ability, each permission in plain words), Sync
 * now, Reconnect and Disconnect. Disconnect asks what happens to the files
 * that came through it: kept as copies (the default) or moved to Trash.
 */

const ORDER: readonly Ability[] = ["files", "calendar", "mail", "tasks"];

export function AccountPage({ connectionId }: { connectionId: string }) {
  const router = useRouter();
  const overview = useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[] } | undefined;
  const account = overview?.connections.find((entry) => entry._id === connectionId);
  const rename = useMutation(api.cloudConnections.rename);
  const setColour = useMutation(api.cloudConnections.setColour);
  const syncConnection = useMutation(api.cloudConnections.syncConnection);
  const disconnect = useMutation(api.cloudConnections.disconnect);
  const switchAbility = useSwitchAbility();
  const [ending, setEnding] = useState(false);
  const [removeFiles, setRemoveFiles] = useState(false);
  const [pending, setPending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [colour, setLocalColour] = useState<ConnectionColour | undefined>();

  if (overview === undefined) return <div className="cx-account cx-account--ghost" data-life-ghost aria-hidden />;
  if (!account)
    return (
      <div className="cx-gone">
        <p>This account isn&apos;t connected anymore.</p>
        <Button variant="secondary" onClick={() => router.push("/connections/accounts")}>
          See your accounts
        </Button>
      </div>
    );

  const tint = hueOf(colour ?? account.colour, "var(--accent)");
  const line = accountLine(account);
  const signedOut = account.state !== "active";
  const offered = ORDER.filter((ability) => account.provider !== "notion" || ability === "files");

  return (
    <article className="cx-account" style={{ "--cx-tint": tint } as CSSProperties} data-line={line}>
      <header className="cx-account-head">
        <GlyphTile glyph={PROVIDER_GLYPH[account.provider]} tint={tint} size={56} className="cx-account-tile" />
        <div className="min-w-0 flex-1">
          <Nickname
            value={account.nickname}
            onSave={(nickname) => void rename({ connectionId: account._id as never, nickname }).catch((error) => toast.error(plainFailure(error)))}
          />
          <p className="cx-account-who">
            {PROVIDER_NAME[account.provider]} · {account.email ?? account.label}
          </p>
          <p className="cx-account-state" data-line={line}>
            {accountSentence(account)}
          </p>
        </div>
        <div className="cx-account-actions">
          {signedOut ? (
            <Button variant="primary" onClick={() => reconnect(account.provider, account._id)}>
              <Icon name="link" size={14} />
              Sign in again
            </Button>
          ) : (
            <Button
              variant="secondary"
              disabled={syncing || !account.linked}
              onClick={() => {
                setSyncing(true);
                void syncConnection({ connectionId: account._id as never })
                  .then((result) => toast.success(result.sent ? `Syncing ${plural(result.sent, "file")} now.` : "Everything is already on its way."))
                  .catch((error) => toast.error(plainFailure(error), { action: { label: "Sign in again", onClick: () => reconnect(account.provider, account._id) } }))
                  .finally(() => setSyncing(false));
              }}
            >
              <Icon name="syncing" size={14} animate={syncing} />
              Sync now
            </Button>
          )}
        </div>
      </header>

      <section className="cx-account-section" aria-labelledby="cx-colour-title">
        <h2 id="cx-colour-title" className="cx-heading">
          Colour
        </h2>
        <p className="cx-quiet">Its files, calendars and mail wear it everywhere.</p>
        <ColourSwatches
          value={colour ?? account.colour}
          onPick={(next) => {
            setLocalColour(next);
            void setColour({ connectionId: account._id as never, colour: next }).catch((error) => toast.error(plainFailure(error)));
          }}
        />
      </section>

      <section className="cx-account-section" aria-labelledby="cx-uses-title" data-spectra-section="abilities">
        <h2 id="cx-uses-title" className="cx-heading">
          What Spectra uses
        </h2>
        <ul className="cx-abilities cx-abilities--page">
          {offered.map((ability) => {
            const state = account.abilities[ability];
            const on = state === "on";
            return (
              <li key={ability} className="cx-ability" data-on={on || undefined} data-soon={state === "not_yet" || undefined}>
                <span className="cx-ability-glyph" aria-hidden>
                  <Icon name={ABILITY_LOOK[ability].glyph} size={16} />
                </span>
                <div className="cx-ability-text">
                  <span className="cx-ability-name">
                    {abilityWord(account.provider, ability)}
                    {state === "not_yet" ? <span className="cx-soon">Soon</span> : null}
                  </span>
                  <span className="cx-ability-permission">
                    {account.provider === "notion" ? "See and change the pages you share" : ABILITY_LOOK[ability].permission}
                  </span>
                  {ability === "files" && on ? <FilesLine account={account} /> : null}
                  {state === "needs_permission" ? (
                    <span className="cx-ability-ask">
                      {PROVIDER_NAME[account.provider]} hasn&apos;t given permission yet.
                      <button type="button" className="cx-fix" onClick={() => reconnect(account.provider, account._id, [ability])}>
                        Give permission
                      </button>
                    </span>
                  ) : null}
                </div>
                <Switch
                  checked={on || state === "needs_permission"}
                  disabled={state === "not_yet" || signedOut}
                  aria-label={`Use ${abilityWord(account.provider, ability).toLowerCase()} from ${account.nickname}`}
                  onCheckedChange={(next) => void switchAbility(account, ability, next)}
                />
              </li>
            );
          })}
        </ul>
      </section>

      <footer className="cx-account-foot">
        <Button variant="ghost" onClick={() => reconnect(account.provider, account._id)}>
          Reconnect
        </Button>
        <Button variant="destructive" onClick={() => setEnding(true)}>
          Disconnect
        </Button>
      </footer>

      <ConfirmDialog
        open={ending}
        title={`Disconnect ${account.nickname}?`}
        detail={
          <span className="flex flex-col gap-3">
            <span>
              {account.linked
                ? `${plural(account.linked, "file")} came through it. They stop syncing.`
                : "Nothing came through it yet."}{" "}
              Nothing changes in {PROVIDER_NAME[account.provider]}.
            </span>
            {account.linked ? (
              <span className="cx-choice" role="radiogroup" aria-label="What happens to its files">
                <label>
                  <input type="radio" name="cx-end" checked={!removeFiles} onChange={() => setRemoveFiles(false)} />
                  Keep them in Spectra as copies
                </label>
                <label>
                  <input type="radio" name="cx-end" checked={removeFiles} onChange={() => setRemoveFiles(true)} />
                  Move them to Trash
                </label>
              </span>
            ) : null}
          </span>
        }
        confirmLabel="Disconnect"
        destructive
        pending={pending}
        onCancel={() => {
          setEnding(false);
          setRemoveFiles(false);
        }}
        onConfirm={() => {
          setPending(true);
          void disconnect({ connectionId: account._id as never, remove: removeFiles })
            .then(() => {
              toast.success(`Disconnected ${account.nickname}.`);
              router.push("/connections");
            })
            .catch((error) => toast.error(plainFailure(error)))
            .finally(() => {
              setPending(false);
              setEnding(false);
            });
        }}
      />
    </article>
  );
}

function FilesLine({ account }: { account: AccountOverview }) {
  const parts = [account.folders ? plural(account.folders, "synced folder") : "", account.files ? plural(account.files, "synced file") : ""].filter(Boolean);
  const source = encodeURIComponent(`cloud:${account._id}`);
  return (
    <span className="cx-ability-files">
      <span>{parts.length ? parts.join(", ") : "Nothing brought in yet"}</span>
      {account.linked ? (
        <Link href={`/library?source=${source}`} className="cx-link">
          Show in Library
        </Link>
      ) : null}
      <Link href={`/library?add=${source}`} className="cx-link">
        Add
      </Link>
    </span>
  );
}

/** The name, edited where it stands: press it, type, Enter or leave to keep, Escape to undo. */
function Nickname({ value, onSave }: { value: string; onSave: (next: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const done = (keep: boolean) => {
    setEditing(false);
    const next = draft.replace(/\s+/g, " ").trim();
    if (keep && next && next !== value) onSave(next);
    else setDraft(value);
  };
  if (editing)
    return (
      <input
        ref={input}
        className="cx-nickname cx-nickname--editing"
        value={draft}
        maxLength={60}
        aria-label="Name"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") done(true);
          if (event.key === "Escape") done(false);
        }}
      />
    );
  return (
    <button
      type="button"
      className="cx-nickname"
      title="Rename"
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
    >
      {value}
      <Icon name="edit" size={14} className="cx-nickname-pen" />
    </button>
  );
}
