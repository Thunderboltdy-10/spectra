"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { PROVIDER_NAME, type Ability, type ConnectionColour } from "../connectors/cloud-links";
import { plainFailure, reconnect, useSwitchAbility } from "./account-actions";
import { ABILITY_LOOK, abilityPermission, abilityWord, accountSentence, hueOf, plural, type AccountOverview } from "./model";
import { ColourSwatches } from "./parts";

/*
 * One account, opened where it stands in "Your connections" (03): what
 * Spectra uses from it (one chip each, pressed to switch), its colour, its
 * name, Sync now, Sign in again and Disconnect. There is no page per account.
 * Disconnect asks what happens to the files that came through it: kept as
 * copies (the default) or moved to Trash.
 */

const ORDER: readonly Ability[] = ["files", "mail", "calendar", "tasks"];

export function AccountSettings({ account, onGone }: { account: AccountOverview; onGone?: () => void }) {
  const rename = useMutation(api.cloudConnections.rename);
  const setColour = useMutation(api.cloudConnections.setColour);
  const syncConnection = useMutation(api.cloudConnections.syncConnection);
  const disconnect = useMutation(api.cloudConnections.disconnect);
  const switchAbility = useSwitchAbility();
  const [ending, setEnding] = useState(false);
  const [removeFiles, setRemoveFiles] = useState(false);
  const [pending, setPending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [switching, setSwitching] = useState<Ability | null>(null);
  const [colour, setLocalColour] = useState<ConnectionColour | undefined>();

  const signedOut = account.state !== "active";
  const offered = ORDER.filter((ability) => account.provider !== "notion" || ability === "files");
  const who = account.email ?? account.label;

  return (
    <div className="cx-row-body" style={{ "--cx-tint": hueOf(colour ?? account.colour, "var(--accent)") } as CSSProperties}>
      <p className="cx-row-sentence">
        {accountSentence(account)}
        {who && who !== account.nickname ? <span className="cx-row-who">{who}</span> : null}
      </p>

      <div className="cx-uses" role="group" aria-label="What Spectra uses">
        {offered.map((ability) => {
          const state = account.abilities[ability];
          const on = state === "on";
          const word = abilityWord(account.provider, ability);
          if (state === "needs_permission")
            return (
              <button key={ability} type="button" className="cx-use" data-state="ask" title={`${PROVIDER_NAME[account.provider]} hasn't given permission yet`} onClick={() => reconnect(account.provider, account._id, [ability])}>
                <Icon name={ABILITY_LOOK[ability].glyph} size={15} />
                {word}
                <span className="cx-use-note">Give permission</span>
              </button>
            );
          return (
            <button
              key={ability}
              type="button"
              className="cx-use"
              data-state={state === "not_yet" ? "soon" : on ? "on" : "off"}
              aria-pressed={on}
              disabled={state === "not_yet" || signedOut || switching === ability}
              title={state === "not_yet" ? `${word} is coming soon` : abilityPermission(account.provider, ability)}
              onClick={() => {
                setSwitching(ability);
                void switchAbility(account, ability, !on).finally(() => setSwitching(null));
              }}
            >
              <Icon name={on ? ABILITY_LOOK[ability].glyph : "add"} size={15} />
              {word}
              {ability === "files" && on && account.linked ? <span className="cx-use-note">{account.linked}</span> : null}
              {state === "not_yet" ? <span className="cx-use-note">Soon</span> : null}
            </button>
          );
        })}
        {account.abilities.files === "on" ? (
          <span className="cx-row-files">
            {account.linked ? (
              <Link href={`/library?source=${encodeURIComponent(`cloud:${account._id}`)}`} className="cx-link">
                Show in Library
              </Link>
            ) : null}
            <Link href={`/library?add=${encodeURIComponent(`cloud:${account._id}`)}`} className="cx-link">
              {account.provider === "notion" ? "Bring in pages" : "Bring in files"}
            </Link>
          </span>
        ) : null}
      </div>

      <div className="cx-row-foot">
        <ColourSwatches
          value={colour ?? account.colour}
          onPick={(next) => {
            setLocalColour(next);
            void setColour({ connectionId: account._id as never, colour: next }).catch((error) => toast.error(plainFailure(error)));
          }}
        />
        <Nickname
          value={account.nickname}
          onSave={(nickname) => void rename({ connectionId: account._id as never, nickname }).catch((error) => toast.error(plainFailure(error)))}
        />
        <span className="flex-1" />
        {signedOut ? (
          <Button variant="primary" size="sm" onClick={() => reconnect(account.provider, account._id)}>
            Sign in again
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="sm"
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
            <Button variant="ghost" size="sm" onClick={() => reconnect(account.provider, account._id)}>
              Sign in again
            </Button>
          </>
        )}
        <Button variant="ghost" size="sm" className="cx-row-disconnect" onClick={() => setEnding(true)}>
          Disconnect
        </Button>
      </div>

      <ConfirmDialog
        open={ending}
        title={`Disconnect ${account.nickname}?`}
        detail={
          <span className="flex flex-col gap-3">
            <span>
              {account.linked ? `${plural(account.linked, "file")} came through it. They stop syncing.` : "Nothing came through it yet."} Nothing changes in{" "}
              {PROVIDER_NAME[account.provider]}.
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
              onGone?.();
            })
            .catch((error) => toast.error(plainFailure(error)))
            .finally(() => {
              setPending(false);
              setEnding(false);
            });
        }}
      />
    </div>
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
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
    >
      <Icon name="edit" size={13} />
      Rename
    </button>
  );
}
