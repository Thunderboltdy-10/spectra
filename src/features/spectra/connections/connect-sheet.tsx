"use client";

import { Suspense, useEffect, useMemo, useState, type CSSProperties } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { PROVIDER_ABILITIES } from "../../../../convex/connectionsShared";
import { Icon, type IconName } from "@/components/icons";
import { SpectraMark } from "@/components/spectra-mark";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { PROVIDER_NAME, type Ability, type CloudProvider, type ConnectionColour } from "../connectors/cloud-links";
import { clearPendingSignIn, startConnect, usePendingSignIn } from "../connectors/start-connect";
import { bringFrom, closeConnectSheet, openConnectSheet, showConnected, useBringing, useConnectSheet, type ConnectSheetState } from "./connect-sheet-store";
import { AddSheet } from "../organization/add-sheet";
import { ABILITY_LOOK, PROVIDER_GLYPH, abilityPermission, abilityWord, hueOf, type AccountOverview } from "./model";
import { ColourSwatches, GlyphTile } from "./parts";
import { plainFailure } from "./account-actions";
import { useSpectraPreferences } from "../settings/preference-store";
import { useSetupDue } from "../onboarding/setup-state";

/*
 * The Connect sheet (03): provider tiles, then "What should Spectra use?"
 * with each permission in plain words, then the provider's own consent
 * screen, then back here, where the new line draws itself into the prism and
 * the account takes a nickname and a colour. The same sheet on every page.
 */

const ORDER: readonly Ability[] = ["files", "calendar", "mail", "tasks"];

type Tile = { id: CloudProvider | "computer" | "ics"; name: string; glyph: IconName; brings: string; soon?: boolean };

const TILES: readonly Tile[] = [
  { id: "google", name: "Google", glyph: "google", brings: "Drive files, Calendar, Tasks and sending from Gmail" },
  { id: "microsoft", name: "Microsoft", glyph: "microsoft", brings: "OneDrive, Outlook mail and calendar, and To Do" },
  { id: "notion", name: "Notion", glyph: "notion", brings: "Your Notion pages, synced both ways" },
  { id: "computer", name: "This computer", glyph: "computer", brings: "Folders on your computer, with Spectra for desktop" },
  { id: "ics", name: "Calendar link", glyph: "calendar", brings: "A calendar's web address", soon: true },
];

/** What a page asked for, else Files: the one thing every provider brings today. */
function startingTicks(provider: CloudProvider, asked: readonly Ability[] | undefined) {
  const ready = ORDER.filter((ability) => PROVIDER_ABILITIES[provider][ability] === "ready");
  const wanted = (asked ?? []).filter((ability) => ready.includes(ability));
  return new Set<Ability>(wanted.length ? wanted : ready.slice(0, 1));
}

const RETURNS: Record<string, { tone: "error" | "info"; text: string; retry?: boolean }> = {
  cancelled: { tone: "info", text: "Nothing was connected.", retry: true },
  failed: { tone: "error", text: "That didn't connect. Try again.", retry: true },
  expired: { tone: "error", text: "That sign-in took too long.", retry: true },
  unavailable: { tone: "info", text: "This isn't set up on this Spectra yet. Ask whoever runs it to add the keys." },
  scope: { tone: "error", text: "Spectra wasn't given access to your files. Connect again and leave that box ticked.", retry: true },
  school: { tone: "error", text: "Your school's account doesn't allow outside apps yet. Ask your school's IT, or connect a personal account.", retry: true },
};

/**
 * Mounted once by the shell. Opens on `?add=1` (any page's "Connect"),
 * shows the provider's answer on `?connector=…`, and otherwise waits for
 * `openConnectSheet`.
 */
export function ConnectSheetMount() {
  return (
    <Suspense fallback={null}>
      <ConnectSheetAddress />
      <SignInWatch />
      <ConnectSheetHost />
    </Suspense>
  );
}

function ConnectSheetAddress() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    const outcome = params.get("connector");
    const add = params.get("add") === "1" && pathname.startsWith("/connections");
    if (!outcome && !add) return;
    const url = new URL(window.location.href);
    const again = params.get("again") === "1";
    for (const key of ["connector", "connection", "add", "provider", "use", "again"]) url.searchParams.delete(key);
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    if (add) {
      const provider = params.get("provider");
      openConnectSheet({
        ...(provider === "google" || provider === "microsoft" || provider === "notion" ? { provider } : {}),
        ticked: (params.get("use") ?? "").split(",").filter((entry): entry is Ability => (ORDER as readonly string[]).includes(entry)),
      });
      return;
    }
    const [provider, result] = (outcome ?? "").split("-") as [CloudProvider, string];
    settleSignIn(provider, result, params.get("connection"), again);
  }, [params, pathname, router]);
  return null;
}

/** How a provider's sign-in ended, said once: the Connected step, or a toast. */
function settleSignIn(provider: CloudProvider, result: string, connectionId: string | null, again: boolean) {
  if (!(provider in PROVIDER_NAME)) return;
  if (result === "connected" && connectionId) {
    if (again) setTimeout(() => toast.success(`${PROVIDER_NAME[provider]} is connected again.`), 0);
    else showConnected(provider, connectionId);
    return;
  }
  const said = RETURNS[result];
  if (!said) return;
  // The toaster mounts after the page, so this waits a tick.
  setTimeout(
    () =>
      toast[said.tone](`${PROVIDER_NAME[provider]}: ${said.text}`, said.retry ? { action: { label: "Try again", onClick: () => openConnectSheet({ provider }) } } : undefined),
    0,
  );
}

/**
 * In the desktop app the provider's sign-in ends in the person's own browser;
 * this window learns how it ended from the sign-in's record, live.
 */
function SignInWatch() {
  const pending = usePendingSignIn();
  const ended = useQuery(api.connectorSignIns.outcome, pending ? { watch: pending.watch } : "skip");
  useEffect(() => {
    if (!pending || !ended) return;
    clearPendingSignIn();
    settleSignIn(ended.provider as CloudProvider, ended.outcome, ended.connectionId, pending.again);
  }, [pending, ended]);
  return null;
}

function ConnectSheetHost() {
  const state = useConnectSheet();
  const bringing = useBringing();
  const router = useRouter();
  // Choices made in "What should Spectra use?" are only kept by going on to
  // the provider, so closing after changing one asks first.
  const [changed, setChanged] = useState(false);
  const [asking, setAsking] = useState(false);
  const stepKey = state ? (state.step === "providers" ? "providers" : `${state.step}:${state.provider}`) : null;
  const [seenKey, setSeenKey] = useState(stepKey);
  if (seenKey !== stepKey) {
    setSeenKey(stepKey);
    setChanged(false);
    setAsking(false);
  }
  return (
    <>
    <AddSheet
      request={bringing ? { ...(bringing.sourceKey ? { sourceKey: bringing.sourceKey } : {}), place: { nodeId: null, name: "your Library" } } : null}
      lockSource={Boolean(bringing?.sourceKey)}
      onClose={() => bringFrom(null)}
      // Files from this browser go through the Library's own Add: it has the upload.
      onShow={(place) => router.push(place.nodeId ? `/library?nodeId=${encodeURIComponent(place.nodeId)}` : "/library")}
    />
    <Dialog
      open={state !== null}
      onOpenChange={(open) => {
        if (open) return;
        if (changed) setAsking(true);
        else closeConnectSheet();
      }}
    >
      {state ? (
        <DialogContent className="cx-sheet" aria-describedby={undefined}>
          <div className="cx-sheet-step" key={stepKey} data-step={state.step}>
            {state.step === "providers" ? <Providers state={state} /> : null}
            {state.step === "abilities" ? <Abilities state={state} provider={state.provider} onChanged={setChanged} /> : null}
            {state.step === "connected" ? <Connected provider={state.provider} connectionId={state.connectionId} /> : null}
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
    <ConfirmDialog
      open={asking}
      title="Leave without connecting?"
      detail={state?.step === "abilities" ? `What you picked for ${PROVIDER_NAME[state.provider]} isn't saved until you continue.` : "What you picked isn't saved until you continue."}
      confirmLabel="Leave"
      cancelLabel="Keep going"
      onCancel={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        setChanged(false);
        closeConnectSheet();
      }}
    />
    </>
  );
}

function Providers({ state }: { state: NonNullable<ConnectSheetState> }) {
  const router = useRouter();
  const accounts = useQuery(api.cloudConnections.mine, {}) as AccountOverview[] | undefined;
  return (
    <>
      <DialogTitle>Add a connection</DialogTitle>
      <DialogDescription className="cx-sheet-lead">Personal and school accounts both work. You can add more than one.</DialogDescription>
      <div className="cx-providers">
        {TILES.map((tile) => {
          const mine = tile.id === "computer" || tile.id === "ics" ? [] : (accounts ?? []).filter((account) => account.provider === tile.id && account.state === "active");
          return (
            <button
              key={tile.id}
              type="button"
              className="cx-provider"
              disabled={tile.soon}
              data-provider={tile.id}
              onClick={() => {
                if (tile.id === "computer") {
                  closeConnectSheet();
                  router.push("/connections/computers?connect=1");
                  return;
                }
                if (tile.id === "ics") return;
                openConnectSheet({ provider: tile.id, ticked: state.ticked, returnTo: state.returnTo });
              }}
            >
              <GlyphTile glyph={tile.glyph} tint="var(--text-primary)" size={36} />
              <span className="cx-provider-text">
                <span className="cx-provider-name">
                  {tile.name}
                  {tile.soon ? <span className="cx-soon">Soon</span> : null}
                </span>
                <span className="cx-provider-brings">{tile.brings}</span>
              </span>
              {mine.length ? (
                <span className="cx-provider-mine" aria-label={`${mine.length} connected`}>
                  {mine.slice(0, 4).map((account) => (
                    <i key={account._id} style={{ "--cx-tint": hueOf(account.colour, "var(--accent)") } as CSSProperties} />
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </>
  );
}

function Abilities({ state, provider, onChanged }: { state: NonNullable<ConnectSheetState>; provider: CloudProvider; onChanged: (changed: boolean) => void }) {
  const [start] = useState(() => startingTicks(provider, state.ticked));
  const [ticked, setTicked] = useState(start);
  const changed = ticked.size !== start.size || [...ticked].some((ability) => !start.has(ability));
  useEffect(() => onChanged(changed), [changed, onChanged]);
  const [leaving, setLeaving] = useState(false);
  // In the desktop app the sign-in goes on in the person's own browser while this sheet waits.
  const pending = usePendingSignIn();
  const inBrowser = leaving && pending?.provider === provider;
  // A sign-in in the browser that ended without connecting (a toast says how) leaves the sheet ready to go again.
  const [waited, setWaited] = useState(false);
  if (inBrowser && !waited) setWaited(true);
  if (waited && !pending) {
    setWaited(false);
    setLeaving(false);
  }
  const offered = ORDER.filter((ability) => PROVIDER_ABILITIES[provider][ability]);
  const go = () => {
    setLeaving(true);
    const back = state.returnTo ?? `${window.location.pathname}${window.location.search}`;
    startConnect(provider, back, { abilities: [...ticked] });
  };
  return (
    <>
      <button type="button" className="cx-back" onClick={() => openConnectSheet({ ticked: state.ticked, returnTo: state.returnTo })}>
        <Icon name="arrowLeft" size={14} />
        All connections
      </button>
      <div className="cx-sheet-head">
        <GlyphTile glyph={PROVIDER_GLYPH[provider]} tint="var(--text-primary)" size={44} />
        <div>
          <DialogTitle>What should Spectra use?</DialogTitle>
          <DialogDescription className="cx-sheet-lead">{PROVIDER_NAME[provider]} asks you to confirm next. Only what&apos;s on is shared.</DialogDescription>
        </div>
      </div>
      <ul className="cx-abilities">
        {offered.map((ability) => {
          const ready = PROVIDER_ABILITIES[provider][ability] === "ready";
          const on = ticked.has(ability);
          return (
            <li key={ability} className="cx-ability" data-on={on || undefined} data-soon={!ready || undefined}>
              <span className="cx-ability-glyph" aria-hidden>
                <Icon name={ABILITY_LOOK[ability].glyph} size={16} />
              </span>
              <label className="cx-ability-text" htmlFor={`cx-ability-${ability}`}>
                <span className="cx-ability-name">
                  {abilityWord(provider, ability)}
                  {ready ? null : <span className="cx-soon">Soon</span>}
                </span>
                <span className="cx-ability-permission">{abilityPermission(provider, ability)}</span>
              </label>
              <Switch
                id={`cx-ability-${ability}`}
                checked={on}
                disabled={!ready}
                onCheckedChange={(next) =>
                  setTicked((current) => {
                    const copy = new Set(current);
                    if (next) copy.add(ability);
                    else copy.delete(ability);
                    return copy;
                  })
                }
              />
            </li>
          );
        })}
      </ul>
      <div className="cx-sheet-foot">
        {inBrowser ? (
          <p className="cx-sheet-waiting" role="status">
            <Icon name="working" size={14} animate />
            Finish signing in to {PROVIDER_NAME[provider]} in your browser. This updates by itself.
          </p>
        ) : null}
        {inBrowser ? (
          <Button variant="ghost" onClick={() => { clearPendingSignIn(); setLeaving(false); }}>Start again</Button>
        ) : (
          <Button variant="primary" disabled={!ticked.size || leaving} onClick={go}>
            {leaving ? <Icon name="working" size={14} animate /> : null}
            Continue to {PROVIDER_NAME[provider]}
          </Button>
        )}
      </div>
    </>
  );
}

function Connected({ provider, connectionId }: { provider: CloudProvider; connectionId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const inLibrary = pathname.startsWith("/library");
  const inConnections = pathname.startsWith("/connections");
  // Over Setup, Connections would open behind it: Setup goes on instead.
  const { preferences } = useSpectraPreferences();
  const inSetup = useSetupDue(preferences.integrations);
  const overview = useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[] } | undefined;
  const account = overview?.connections.find((entry) => entry._id === connectionId);
  const rename = useMutation(api.cloudConnections.rename);
  const setColour = useMutation(api.cloudConnections.setColour);
  const [nickname, setNickname] = useState<string | null>(null);
  const [colour, setLocalColour] = useState<ConnectionColour | undefined>();
  const shownColour = colour ?? account?.colour;
  const tint = hueOf(shownColour, "var(--accent)");
  const next = useMemo(() => ORDER.filter((ability) => account?.abilities[ability] === "on"), [account]);

  const save = async () => {
    const name = (nickname ?? "").trim();
    if (account && name && name !== account.nickname) await rename({ connectionId: account._id as never, nickname: name }).catch((error) => toast.error(plainFailure(error)));
  };
  const pick = (value: ConnectionColour) => {
    setLocalColour(value);
    if (account) void setColour({ connectionId: account._id as never, colour: value }).catch((error) => toast.error(plainFailure(error)));
  };
  const finish = async (href?: string) => {
    await save();
    closeConnectSheet();
    if (href) router.push(href);
  };

  return (
    <>
      <div className="cx-arrival" style={{ "--cx-tint": tint } as CSSProperties} aria-hidden>
        <GlyphTile glyph={PROVIDER_GLYPH[provider]} tint={tint} size={48} />
        <svg className="cx-arrival-line" viewBox="0 0 200 20" preserveAspectRatio="none">
          <path d="M2 10 H198" pathLength={100} />
          <circle r="3.2" cy="10">
            <animate attributeName="cx" from="2" to="198" dur="1.6s" begin="0.9s" repeatCount="indefinite" />
          </circle>
        </svg>
        <span className="cx-arrival-prism">
          <SpectraMark size={40} />
        </span>
      </div>
      <DialogTitle className="cx-arrival-title">
        {account ? `Connected as ${account.email ?? account.label}` : `${PROVIDER_NAME[provider]} is connected`}
      </DialogTitle>
      <DialogDescription className="cx-sheet-lead">Name it and give it a colour. Both show wherever it appears.</DialogDescription>
      <div className="cx-identity">
        <label className="cx-field">
          <span className="cx-field-label">Name</span>
          <Input
            value={nickname ?? account?.nickname ?? ""}
            onChange={(event) => setNickname(event.target.value.slice(0, 60))}
            onBlur={() => void save()}
            placeholder={PROVIDER_NAME[provider]}
            disabled={!account}
          />
        </label>
        <div className="cx-field">
          <span className="cx-field-label">Colour</span>
          <ColourSwatches value={shownColour} onPick={pick} />
        </div>
      </div>
      {next.length ? (
        <div className="cx-next">
          <span className="cx-field-label">Next</span>
          {next.includes("files") ? (
            <button
              type="button"
              className="cx-next-row"
              onClick={() => {
                // Stay on this page: the Library opens its own sheet, anywhere else the sheet opens over the page.
                if (inLibrary) void finish(`/library?add=${encodeURIComponent(`cloud:${connectionId}`)}`);
                else void finish().then(() => bringFrom({ sourceKey: `cloud:${connectionId}` }));
              }}
            >
              <Icon name="folder" size={16} />
              <span className="min-w-0 flex-1">
                <span className="cx-next-name">{provider === "notion" ? "Bring in pages" : "Bring in files"}</span>
                <span className="cx-next-line">Pick what to sync into your Library</span>
              </span>
              <Icon name="chevronRight" size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="cx-sheet-foot">
        {inConnections || inSetup ? null : (
          <Button variant="secondary" onClick={() => void finish("/connections")}>
            See in Connections
          </Button>
        )}
        <Button variant="primary" onClick={() => void finish()}>
          Done
        </Button>
      </div>
    </>
  );
}
