"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { OverflowMenu } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { PROVIDER_NAME, type Ability, type ConnectionColour } from "../connectors/cloud-links";
import { plainFailure, reconnect, useSwitchAbility } from "./account-actions";
import { ABILITY_LOOK, abilityPermission, abilityWord, accountSentence, accountStatus, hueOf, plural, type AccountOverview } from "./model";
import { bringFrom } from "./connect-sheet-store";
import { ColourSwatches } from "./parts";

/*
 * One account, opened where it stands in "Your connections" (03): who it is
 * and how it syncs as pills, what Spectra uses from it (one chip each, pressed
 * to switch; new permissions gather for one sign-in), then Bring in and Show
 * in Library first, with colour, Sync now and the rest quieter beside them.
 * Bring in opens the Add sheet here, on this account. There is no page per account.
 * Disconnect asks what happens to the files that came through it: kept as
 * copies (the default) or moved to Trash.
 */

const ORDER: readonly Ability[] = ["files", "mail", "calendar", "tasks"];

export function AccountSettings({ account, onGone }: { account: AccountOverview; onGone?: () => void }) {
  const rename = useMutation(api.cloudConnections.rename);
  const setColour = useMutation(api.cloudConnections.setColour);
  const syncConnection = useMutation(api.cloudConnections.syncConnection);
  const disconnect = useMutation(api.cloudConnections.disconnect);
  // New permissions are gathered, then asked for in one sign-in.
  const [asking, setAsking] = useState<readonly Ability[]>([]);
  const gather = (ability: Ability) => setAsking((current) => (current.includes(ability) ? current.filter((entry) => entry !== ability) : [...current, ability]));
  const switchAbility = useSwitchAbility({ onConsent: gather });
  const [ending, setEnding] = useState(false);
  const [removeFiles, setRemoveFiles] = useState(false);
  const [pending, setPending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [switching, setSwitching] = useState<Ability | null>(null);
  const [colour, setLocalColour] = useState<ConnectionColour | undefined>();
  const [renaming, setRenaming] = useState(false);
  const router = useRouter();

  const signedOut = account.state !== "active";
  const offered = ORDER.filter((ability) => account.provider !== "notion" || ability === "files");
  const who = account.email ?? account.label;
  const status = accountStatus(account);
  const filesOn = account.abilities.files === "on";

  return (
    <div className="cx-row-body" style={{ "--cx-tint": hueOf(colour ?? account.colour, "var(--accent)") } as CSSProperties}>
      <div className="cx-row-pills">
        {who && who !== account.nickname ? (
          <span className="cx-pill" title={who}>
            <Icon name="person" size={13} />
            <span className="min-w-0 truncate">{who}</span>
          </span>
        ) : null}
        <span className="cx-pill" data-tone={status.tone} title={accountSentence(account)}>
          <span className="cx-pill-dot" aria-hidden />
          {status.text}
        </span>
        {account.linked ? (
          <span className="cx-pill">
            <Icon name="document" size={13} />
            {plural(account.linked, account.provider === "notion" ? "page" : "file")} in Spectra
          </span>
        ) : null}
      </div>

      <div className="cx-uses" role="group" aria-label="What Spectra uses">
        {offered.map((ability) => {
          const state = account.abilities[ability];
          const on = state === "on";
          const word = abilityWord(account.provider, ability);
          const asked = asking.includes(ability);
          if (state === "needs_permission" || asked)
            return (
              <button
                key={ability}
                type="button"
                className="cx-use"
                data-state="ask"
                aria-pressed={asked}
                title={`${PROVIDER_NAME[account.provider]} hasn't given permission yet`}
                onClick={() => gather(ability)}
              >
                <Icon name={asked ? "check" : ABILITY_LOOK[ability].glyph} size={15} />
                {word}
                <span className="cx-use-note">{asked ? "Asks at sign-in" : "Give permission"}</span>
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
              <Icon name={switching === ability ? "working" : on ? ABILITY_LOOK[ability].glyph : "add"} size={15} animate={switching === ability} />
              {word}
              {state === "not_yet" ? <span className="cx-use-note">Soon</span> : null}
            </button>
          );
        })}
      </div>

      {asking.length ? (
        <div className="cx-asking" role="status">
          <span>
            {PROVIDER_NAME[account.provider]} asks once for {listWords(asking.map((ability) => abilityWord(account.provider, ability).toLowerCase()))}.
          </span>
          <Button variant="primary" size="sm" onClick={() => reconnect(account.provider, account._id, asking)}>
            Sign in to allow
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setAsking([])}>
            Not now
          </Button>
        </div>
      ) : null}

      <div className="cx-row-foot">
        {signedOut ? (
          <Button variant="primary" size="sm" onClick={() => reconnect(account.provider, account._id)}>
            Sign in again
          </Button>
        ) : filesOn ? (
          <>
            <button type="button" className="cx-act" data-strong="" onClick={() => bringFrom(account._id)}>
              <Icon name="add" size={15} />
              {account.provider === "notion" ? "Bring in pages" : "Bring in files"}
            </button>
            {account.linked ? (
              <button type="button" className="cx-act" onClick={() => router.push(`/library?source=${encodeURIComponent(`cloud:${account._id}`)}`)}>
                <Icon name="library" size={15} />
                Show in Library
              </button>
            ) : null}
          </>
        ) : null}
        <span className="flex-1" />
        {renaming ? (
          <Nickname
            value={account.nickname}
            onDone={() => setRenaming(false)}
            onSave={(nickname) => void rename({ connectionId: account._id as never, nickname }).catch((error) => toast.error(plainFailure(error)))}
          />
        ) : null}
        <ColourPicker
          value={colour ?? account.colour}
          onPick={(next) => {
            setLocalColour(next);
            void setColour({ connectionId: account._id as never, colour: next }).catch((error) => toast.error(plainFailure(error)));
          }}
        />
        {!signedOut ? (
          <Button
            variant="ghost"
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
        ) : null}
        <OverflowMenu
          label={`More for ${account.nickname}`}
          size={32}
          items={[
            { key: "rename", label: "Rename", icon: "edit" },
            ...(!signedOut ? [{ key: "signin" as const, label: "Sign in again", icon: "signIn" as const }] : []),
            { key: "disconnect", label: "Disconnect", icon: "unlinked", divided: true },
          ]}
          onSelect={(key) => {
            if (key === "rename") setRenaming(true);
            else if (key === "signin") reconnect(account.provider, account._id);
            else setEnding(true);
          }}
        />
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

/** The name, edited where it stands: type, Enter or leave to keep, Escape to undo. */
function Nickname({ value, onSave, onDone }: { value: string; onSave: (next: string) => void; onDone: () => void }) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const done = (keep: boolean) => {
    const next = draft.replace(/\s+/g, " ").trim();
    if (keep && next && next !== value) onSave(next);
    onDone();
  };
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
}

/** "mail", "mail and calendar", "mail, calendar and tasks". */
function listWords(words: readonly string[]) {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The connection's colour as one small dot; pressed, the six colours open beside it. */
function ColourPicker({ value, onPick }: { value?: string; onPick: (colour: ConnectionColour) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="cx-colour-dot" aria-label="Colour" title="Colour" style={{ "--cx-tint": hueOf(value, "var(--accent)") } as CSSProperties} />
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="cx-colour-pop">
        <ColourSwatches
          value={value}
          onPick={(next) => {
            onPick(next);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
