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
import { AccountDetails, ChangeLines, type AbilityChange } from "./account-sources";
import { ABILITY_LOOK, abilityPermission, abilityWord, accountSentence, accountStatus, hueOf, plural, type AccountOverview } from "./model";
import { ColourSwatches } from "./parts";

/*
 * One account, opened where it stands in "Your connections" (03): who it is
 * and how it syncs as pills; what Spectra uses from it, one chip each, where
 * a press only marks the change and Apply first shows what it would do; what
 * needs you there and what syncs through it (account-sources.tsx); then Show
 * in Library, with colour, Sync now and the rest quieter beside them. Adding
 * is the row's own Add, open or not. There is no page per account.
 * Disconnect shows the same consequences, for keeping the files as copies
 * (the default) or moving them to Trash.
 */

const ORDER: readonly Ability[] = ["files", "mail", "calendar", "tasks"];

export function AccountSettings({ account, onGone }: { account: AccountOverview; onGone?: () => void }) {
  const rename = useMutation(api.cloudConnections.rename);
  const setColour = useMutation(api.cloudConnections.setColour);
  const syncConnection = useMutation(api.cloudConnections.syncConnection);
  const disconnect = useMutation(api.cloudConnections.disconnect);
  // A press marks the change; Apply shows what it does, then makes it. New permissions go to one sign-in.
  const [staged, setStaged] = useState<Partial<Record<Ability, boolean>>>({});
  const [reviewing, setReviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const consents = useRef<Ability[]>([]);
  const switchAbility = useSwitchAbility({ onConsent: (ability) => consents.current.push(ability) });
  const [ending, setEnding] = useState(false);
  const [removeFiles, setRemoveFiles] = useState(false);
  const [pending, setPending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [colour, setLocalColour] = useState<ConnectionColour | undefined>();
  const [renaming, setRenaming] = useState(false);
  const router = useRouter();

  const signedOut = account.state !== "active";
  const offered = ORDER.filter((ability) => account.provider !== "notion" || ability === "files");
  const who = account.email ?? account.label;
  const status = accountStatus(account);
  const filesOn = account.abilities.files === "on";
  const changes: AbilityChange[] = ORDER.flatMap((ability) => (staged[ability] === undefined ? [] : [{ ability, on: staged[ability]! }]));

  const apply = async () => {
    setApplying(true);
    consents.current = [];
    let failed = false;
    for (const change of changes) if ((await switchAbility(account, change.ability, change.on)) === null) failed = true;
    setApplying(false);
    setReviewing(false);
    setStaged({});
    if (consents.current.length) reconnect(account.provider, account._id, consents.current);
    else if (!failed) toast.success(changes.length === 1 ? "Change applied." : "Changes applied.");
  };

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
          const marked = staged[ability];
          const shown = marked ?? on;
          const look = state === "not_yet" ? "soon" : marked !== undefined ? (shown ? "on" : "off") : state === "needs_permission" ? "ask" : on ? "on" : "off";
          return (
            <button
              key={ability}
              type="button"
              className="cx-use"
              data-state={look}
              data-staged={marked !== undefined ? (marked ? "on" : "off") : undefined}
              aria-pressed={shown}
              disabled={state === "not_yet" || signedOut || applying}
              title={state === "not_yet" ? `${word} is coming soon` : state === "needs_permission" ? `${PROVIDER_NAME[account.provider]} hasn't given permission yet` : abilityPermission(account.provider, ability)}
              onClick={() =>
                setStaged((current) => {
                  const next = { ...current };
                  const want = !(current[ability] ?? on);
                  if (want === on) delete next[ability];
                  else next[ability] = want;
                  return next;
                })
              }
            >
              <Icon name={shown ? ABILITY_LOOK[ability].glyph : "add"} size={15} />
              {word}
              {state === "not_yet" ? <span className="cx-use-note">Soon</span> : null}
              {marked !== undefined ? <span className="cx-use-note">{marked ? "Turns on" : "Turns off"}</span> : null}
              {marked === undefined && state === "needs_permission" ? <span className="cx-use-note">Give permission</span> : null}
            </button>
          );
        })}
      </div>

      {changes.length ? (
        <div className="cx-staged" role="status">
          <span>
            {listWords(changes.map((change) => `${abilityWord(account.provider, change.ability)} ${change.on ? "on" : "off"}`))}. Not applied yet.
          </span>
          <Button variant="primary" size="sm" disabled={applying} onClick={() => setReviewing(true)}>
            Review and apply
          </Button>
          <Button variant="ghost" size="sm" disabled={applying} onClick={() => setStaged({})}>
            Undo
          </Button>
        </div>
      ) : null}

      <AccountDetails account={account} />

      <div className="cx-row-foot">
        {signedOut ? (
          <Button variant="primary" size="sm" onClick={() => reconnect(account.provider, account._id)}>
            Sign in again
          </Button>
        ) : filesOn && account.linked ? (
          <button type="button" className="cx-act" onClick={() => router.push(`/library?source=${encodeURIComponent(`cloud:${account._id}`)}`)}>
            <Icon name="library" size={15} />
            Show in Library
          </button>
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
                .then((result) => toast.success(result.sent ? `Syncing ${plural(result.sent, "file")} now${result.looking ? ", and looking for new ones" : ""}.` : result.looking ? "Looking for new files now." : "Everything is already on its way."))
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
        open={reviewing}
        title={`Apply to ${account.nickname}?`}
        detail={reviewing ? <ChangeLines connectionId={account._id} changes={changes} /> : null}
        confirmLabel="Apply"
        destructive={changes.some((change) => !change.on)}
        pending={applying}
        onCancel={() => setReviewing(false)}
        onConfirm={() => void apply()}
      />

      <ConfirmDialog
        open={ending}
        title={`Disconnect ${account.nickname}?`}
        detail={
          <span className="flex flex-col gap-3">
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
            {ending ? <ChangeLines connectionId={account._id} disconnect={{ remove: removeFiles }} /> : null}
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
