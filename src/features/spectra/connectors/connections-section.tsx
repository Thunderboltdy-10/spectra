"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { CloudLinkDialog, type CloudLinkIntent } from "./cloud-link-dialog";
import { PROVIDER_NAME, connectHref, hereForReturn, type CloudConnection, type CloudProvider } from "./cloud-links";

/*
 * The profile's Connections page: Notion and Google as places a work can also
 * live, each shown by its apps' icons, and Outlook to come. From here a place
 * is connected, a page or file is brought in, and an account is ended.
 */

type PlaceConnection = CloudConnection & { linked: number; syncing: number; paused: number; syncedAt?: number };
type Overview = { connections: PlaceConnection[]; more: boolean };

/** The apps each place covers, drawn as the Office apps are. */
const APPS: Record<CloudProvider, IconName[]> = {
  notion: ["notion"],
  google: ["googleDocs", "googleSheets", "googleSlides"],
};

const PLACES: ReadonlyArray<{ provider: CloudProvider; covers: string; bringIn: string }> = [
  { provider: "notion", covers: "Pages, kept in step with your documents.", bringIn: "Bring in a page" },
  { provider: "google", covers: "Docs, Sheets and Slides, kept in step with your documents, sheets and presentations.", bringIn: "Bring in a file" },
];

export function ConnectionsSection() {
  const overview = useQuery(api.cloudConnections.overview, {}) as Overview | undefined;
  const disconnect = useMutation(api.cloudConnections.disconnect);
  const [ending, setEnding] = useState<PlaceConnection | null>(null);
  const [pending, setPending] = useState(false);
  const [intent, setIntent] = useState<CloudLinkIntent | null>(null);
  useConnectorReturn();

  return (
    <section className="cloud-places" aria-labelledby="cloud-places-title">
      <h2 id="cloud-places-title" className="sr-only">
        Connections
      </h2>
      <div className="cloud-places-grid">
        {PLACES.map((place) => (
          <Place
            key={place.provider}
            place={place}
            connections={overview?.connections.filter((connection) => connection.provider === place.provider)}
            onBringIn={() => setIntent({ mode: "import", provider: place.provider })}
            onEnd={setEnding}
          />
        ))}
        <Soon name="Outlook" apps={["outlook"]} covers="Mail and calendar, beside the works they are about." />
      </div>
      <CloudLinkDialog intent={intent} onClose={() => setIntent(null)} />
      <ConfirmDialog
        open={ending !== null}
        title={ending ? `Disconnect ${PROVIDER_NAME[ending.provider]}?` : ""}
        detail={
          ending
            ? `${ending.linked ? `${ending.linked === 1 ? "The work" : `The ${ending.linked} works`} linked through ${ending.label} stop syncing. Spectra keeps ${ending.linked === 1 ? "it" : "them"}, with the latest from ${PROVIDER_NAME[ending.provider]}. ` : ""}Nothing changes in ${PROVIDER_NAME[ending.provider]}.`
            : ""
        }
        confirmLabel="Disconnect"
        destructive
        pending={pending}
        onCancel={() => setEnding(null)}
        onConfirm={() => {
          if (!ending) return;
          setPending(true);
          void disconnect({ connectionId: ending._id as never })
            .then(() => toast.success(`Disconnected ${PROVIDER_NAME[ending.provider]}.`))
            .catch(() => toast.error("That didn't work. Try again."))
            .finally(() => {
              setPending(false);
              setEnding(null);
            });
        }}
      />
    </section>
  );
}

function Place({
  place,
  connections,
  onBringIn,
  onEnd,
}: {
  place: (typeof PLACES)[number];
  connections: PlaceConnection[] | undefined;
  onBringIn: () => void;
  onEnd: (connection: PlaceConnection) => void;
}) {
  const { provider } = place;
  const name = PROVIDER_NAME[provider];
  const active = (connections ?? []).filter((connection) => connection.state === "active");
  const signedOut = (connections ?? []).filter((connection) => connection.state !== "active");
  const state =
    connections === undefined
      ? "loading"
      : active.length
        ? active.some((connection) => connection.syncing) ? "syncing" : "connected"
        : signedOut.length ? "signed-out" : "open";
  const connect = () => window.location.assign(connectHref(provider, hereForReturn()));
  const linked = active.reduce((sum, connection) => sum + connection.linked, 0);

  return (
    <article className="cloud-place" data-provider={provider} data-state={state} aria-busy={state === "loading" || undefined}>
      <div className="cloud-place-body">
        <div className="cloud-place-title">
          <span className="cloud-place-icons" aria-hidden>
            {APPS[provider].map((app) => (
              <Icon key={app} name={app} size={36} />
            ))}
          </span>
          <h3 className="cloud-place-name">{name}</h3>
          {state === "syncing" ? <span className="cloud-place-live">Syncing</span> : null}
        </div>
        <p className="cloud-place-covers">{place.covers}</p>
        {active.length ? (
          <ul className="cloud-place-accounts">
            {active.map((connection) => (
              <li key={connection._id} className="cloud-place-account">
                <span className="cloud-place-account-text">
                  <span className="cloud-place-account-label">{connection.label}</span>
                  <span className="cloud-place-account-detail" data-tone={connection.paused || connection.waitingUntil ? "warning" : undefined}>
                    {accountLine(connection)}
                  </span>
                </span>
                <Button variant="ghost" onClick={() => onEnd(connection)}>
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {signedOut.length ? (
          <p className="cloud-place-warning" role="status">
            {active.length
              ? `${signedOut.map((connection) => connection.label).join(", ")} signed out. Its links wait until you sign in again.`
              : `You were signed out of ${name}. Links through it wait until you sign in again.`}
          </p>
        ) : null}
        {state === "connected" && !linked ? (
          <p className="cloud-place-hint">Link a work from its More menu, or bring one in from here.</p>
        ) : null}
      </div>
      <div className="cloud-place-actions">
        {state === "loading" ? null : active.length ? (
          <>
            <Button variant="primary" onClick={onBringIn}>
              {place.bringIn}
            </Button>
            {signedOut.length ? (
              <Button variant="secondary" onClick={connect}>
                Sign in again
              </Button>
            ) : (
              <Button variant="ghost" onClick={connect}>
                Add another account
              </Button>
            )}
          </>
        ) : (
          <Button variant="primary" className="cloud-place-connect" onClick={connect}>
            {signedOut.length ? `Sign in to ${name} again` : `Connect ${name}`}
          </Button>
        )}
      </div>
    </article>
  );
}

/** A place on its way: shown so it can be expected, with nothing to press yet. */
function Soon({ name, apps, covers }: { name: string; apps: IconName[]; covers: string }) {
  return (
    <article className="cloud-place" data-state="soon" aria-label={`${name}, coming soon`}>
      <div className="cloud-place-body">
        <div className="cloud-place-title">
          <span className="cloud-place-icons" aria-hidden>
            {apps.map((app) => (
              <Icon key={app} name={app} size={36} />
            ))}
          </span>
          <h3 className="cloud-place-name">{name}</h3>
          <span className="cloud-place-soon">Coming soon</span>
        </div>
        <p className="cloud-place-covers">{covers}</p>
      </div>
    </article>
  );
}

function accountLine(connection: PlaceConnection) {
  if (!connection.linked) return "Connected, nothing linked yet";
  const works = `${connection.linked} ${connection.linked === 1 ? "work" : "works"} linked`;
  if (connection.paused) return `${works}, ${connection.paused} paused`;
  if (connection.waitingUntil) return `${works}, the rest syncs ${until(connection.waitingUntil)}`;
  if (connection.syncing) return `${works}, syncing now`;
  return connection.syncedAt ? `${works}, synced ${since(connection.syncedAt)}` : works;
}

function until(at: number) {
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return new Date(at).toDateString() === new Date().toDateString() ? `at ${time}` : `tomorrow at ${time}`;
}

function since(at: number) {
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const RETURNS: Record<string, { tone: "success" | "error" | "info"; text: string }> = {
  "notion-connected": { tone: "success", text: "Notion is connected. Bring in a page, or link a document from its More menu." },
  "google-connected": { tone: "success", text: "Google is connected. Bring in a file, or link a document, sheet or presentation from its More menu." },
  "notion-cancelled": { tone: "info", text: "Notion wasn't connected." },
  "google-cancelled": { tone: "info", text: "Google wasn't connected." },
  "notion-failed": { tone: "error", text: "Notion couldn't be connected. Try again." },
  "google-failed": { tone: "error", text: "Google couldn't be connected. Try again." },
  "notion-expired": { tone: "error", text: "That sign-in took too long. Connect Notion again." },
  "google-expired": { tone: "error", text: "That sign-in took too long. Connect Google again." },
  "notion-unavailable": { tone: "info", text: "Notion can't be connected here yet. Ask whoever runs Spectra to set it up." },
  "google-unavailable": { tone: "info", text: "Google can't be connected here yet. Ask whoever runs Spectra to set it up." },
  "google-scope": { tone: "error", text: "Google wasn't given access to the files Spectra makes or you choose. Connect again and leave that box ticked." },
};

/** Says how a provider's sign-in went, once, on the page it came back to. */
export function useConnectorReturn() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("connector");
    if (!outcome) return;
    url.searchParams.delete("connector");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    const said = RETURNS[outcome];
    if (!said) return;
    // The toaster mounts after the page, so this waits a tick; the parameter is gone already, so it is said once.
    setTimeout(() => toast[said.tone](said.text), 0);
  }, []);
}
