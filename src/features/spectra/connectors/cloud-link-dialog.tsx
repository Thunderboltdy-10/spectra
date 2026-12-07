"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { Loader2 } from "@/components/icons/glyph-icons";
import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/search-field";
import { Segmented } from "@/components/ui/segmented";
import { SelectField } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { spectraBus } from "../events";
import { keepWhereUsual } from "../bridge/device-works";
import {
  KINDS_FOR_TYPE,
  KIND_NAME,
  PROVIDER_NAME,
  exportCloud,
  hereForReturn,
  importCloud,
  pickGoogleFile,
  providerOfKind,
  searchNotionPages,
  type CloudConnection,
  type CloudKind,
  type CloudProvider,
  type NotionPageChoice,
} from "./cloud-links";
import { startConnect } from "./start-connect";

/*
 * One place to link a work with Notion or Google, or to bring a page or file
 * in as a new work. Linking makes the other side's copy and keeps both in
 * step; nothing is copied twice and the work stays where it is kept. Opened
 * from one provider's place, it is that provider's list straight away (for
 * Google, Drive's own picker opens at once).
 */

export type CloudLinkIntent =
  | { mode: "import"; parentNodeId?: string | null; provider?: CloudProvider }
  | { mode: "export"; workId: string; blueprintKey: string; title: string; kind?: CloudKind; linked?: CloudKind[] };

const IMPORT_CHOICES: ReadonlyArray<{ value: CloudProvider; label: string }> = [
  { value: "notion", label: "Notion" },
  { value: "google", label: "Google Drive" },
];

export function CloudLinkDialog({ intent, onClose }: { intent: CloudLinkIntent | null; onClose: () => void }) {
  return (
    <Dialog open={intent !== null} onOpenChange={(open) => !open && onClose()}>
      {intent ? <CloudLinkBody key={intent.mode === "export" ? intent.workId : "import"} intent={intent} onClose={onClose} /> : null}
    </Dialog>
  );
}

function CloudLinkBody({ intent, onClose }: { intent: CloudLinkIntent; onClose: () => void }) {
  const connections = useQuery(api.cloudConnections.mine, {}) as CloudConnection[] | undefined;
  const exportKinds = useMemo(
    () => (intent.mode === "export" ? (KINDS_FOR_TYPE[intent.blueprintKey] ?? []).filter((kind) => !intent.linked?.includes(kind)) : []),
    [intent],
  );
  const [kind, setKind] = useState<CloudKind | null>(() =>
    intent.mode === "export" ? intent.kind ?? exportKinds[0] ?? null : null);
  const fixedProvider = intent.mode === "import" ? intent.provider : undefined;
  const [importProvider, setImportProvider] = useState<CloudProvider>(fixedProvider ?? "notion");
  const provider: CloudProvider = intent.mode === "export" ? (kind ? providerOfKind(kind) : "notion") : importProvider;
  const usable = (connections ?? []).filter((connection) => connection.provider === provider && connection.state === "active");
  const [connectionId, setConnectionId] = useState<string>("");
  const connection = usable.find((entry) => entry._id === connectionId) ?? usable[0] ?? null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  /** Runs one step; the dialog closes when it is done, unless the step says to stay (a picker closed unanswered). */
  const finish = async (run: () => Promise<void | "stay">) => {
    setBusy(true);
    setProblem("");
    try {
      if ((await run()) !== "stay") onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  /** A new linked work, kept where this person keeps theirs, then opened. */
  const welcome = async (workId: string, from: string) => {
    // Still linked either way: if it can't move here now, it syncs from online.
    await keepWhereUsual(workId).catch(() => false);
    toast.success(`Brought in from ${from}. Changes on either side now reach the other.`);
    void spectraBus.command("work.open", { workId });
  };

  const bringIn = (externalId: string, from: string) =>
    finish(async () => {
      if (!connection || intent.mode !== "import") return;
      const made = await importCloud({ provider, connectionId: connection._id, externalId, parentNodeId: intent.parentNodeId });
      // Spectra already has this file elsewhere (by its bytes): that one opens instead of a second copy.
      const had = made.already?.[0];
      if (had) {
        toast(`Already in Spectra as ${had.title}${had.place ? ` in ${had.place}` : ""}.`);
        void spectraBus.command("work.open", { workId: had.workId });
        return;
      }
      if (!made.workId) throw new Error("That couldn't be brought in. Try again.");
      await welcome(made.workId, from);
    });

  const chooseFromDrive = () =>
    finish(async () => {
      if (!connection || intent.mode !== "import") return;
      const picked = await pickGoogleFile(connection._id);
      if (!picked) return "stay";
      const made = await importCloud({ provider: "google", connectionId: connection._id, externalId: picked.id, parentNodeId: intent.parentNodeId });
      if (!made.workId) throw new Error("That couldn't be brought in. Try again.");
      await welcome(made.workId, "Google");
    });

  // Asked for Google from its own place: Drive's picker is the list, so it opens now, once.
  const pickerOpened = useRef(false);
  // With two Google accounts the student picks one first.
  const autoPick = fixedProvider === "google" && usable.length === 1 && connections !== undefined;
  useEffect(() => {
    if (!autoPick || pickerOpened.current) return;
    pickerOpened.current = true;
    void chooseFromDrive();
    // Runs once, when the connection is known; later renders must not open it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPick]);

  const sendTo = (parentPageId?: string) =>
    finish(async () => {
      if (!connection || !kind || intent.mode !== "export") return;
      const made = await exportCloud({ kind, connectionId: connection._id, workId: intent.workId, title: intent.title, parentPageId });
      toast.success(`Linked with ${KIND_NAME[kind]}. The first sync is on its way.`, made.url
        ? { action: { label: `Open in ${PROVIDER_NAME[providerOfKind(kind)]}`, onClick: () => { window.open(made.url, "_blank", "noopener"); } } }
        : undefined);
    });

  const title = intent.mode === "import"
    ? fixedProvider ? `Bring in from ${IMPORT_CHOICES.find((choice) => choice.value === fixedProvider)!.label}` : "Bring in from Notion or Google"
    : "Sync with Notion or Google";
  const description =
    intent.mode === "import"
      ? "The page or file becomes a work here, linked: edits on either side reach the other."
      : `“${intent.title || "Untitled"}” gets a copy there, and edits on either side reach the other.`;

  return (
    <DialogContent className="cloud-link max-w-[520px] gap-0 p-0">
      <header className="cloud-link-head">
        <DialogTitle className="cloud-link-title">{title}</DialogTitle>
        <DialogDescription className="cloud-link-quiet">{description}</DialogDescription>
      </header>
      <div className="cloud-link-body">
        {intent.mode === "import" && !fixedProvider ? (
          <Segmented className="justify-self-start" label="Bring in from" value={importProvider} onChange={(value) => { setImportProvider(value); setProblem(""); }} options={IMPORT_CHOICES} />
        ) : intent.mode === "export" && exportKinds.length > 1 ? (
          <Segmented
            className="justify-self-start"
            label="Sync with"
            value={kind ?? exportKinds[0]!}
            onChange={(value) => { setKind(value); setProblem(""); }}
            options={exportKinds.map((value) => ({ value, label: KIND_NAME[value] }))}
          />
        ) : null}

        {intent.mode === "export" && !kind ? (
          <p className="cloud-link-note">This work already syncs everywhere it can.</p>
        ) : connections === undefined ? (
          <p className="cloud-link-note"><Loader2 className="size-4 animate-spin" /> Checking your connections…</p>
        ) : !connection ? (
          <ConnectFirst provider={provider} />
        ) : (
          <>
            {usable.length > 1 ? (
              <SelectField
                label={`${PROVIDER_NAME[provider]} account`}
                value={connection._id}
                onChange={setConnectionId}
                options={usable.map((entry) => ({ value: entry._id, label: entry.label }))}
                layer="modal"
              />
            ) : (
              <p className="cloud-link-account">Using {connection.label}</p>
            )}
            {provider === "notion" ? (
              <NotionPages
                connectionId={connection._id}
                busy={busy}
                purpose={intent.mode === "import" ? "import" : "parent"}
                onChoose={(page) => (intent.mode === "import" ? bringIn(page.id, "Notion") : sendTo(page.id))}
              />
            ) : intent.mode === "import" ? (
              <div className="cloud-link-actions">
                <Button variant="primary" disabled={busy} onClick={() => void chooseFromDrive()}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  Choose from Google Drive
                </Button>
                <p className="cloud-link-quiet">Spectra sees only the files you choose there.</p>
              </div>
            ) : (
              <div className="cloud-link-actions">
                <p className="cloud-link-note">A new {KIND_NAME[kind!]} file is made in your Drive, named after this work.</p>
                <Button variant="primary" disabled={busy} onClick={() => void sendTo()}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  Make it and sync
                </Button>
              </div>
            )}
          </>
        )}
        {problem ? <p className="cloud-link-problem" role="alert">{problem}</p> : null}
      </div>
    </DialogContent>
  );
}

function ConnectFirst({ provider }: { provider: CloudProvider }) {
  return (
    <div className="cloud-link-actions">
      <p className="cloud-link-note">
        {provider === "notion"
          ? "Connect Notion first. Notion asks which pages Spectra may see; only those can be linked."
          : "Connect your Google account first. Spectra sees only the files you choose or it makes."}
      </p>
      <Button variant="primary" onClick={() => startConnect(provider, hereForReturn())}>
        Connect {PROVIDER_NAME[provider]}
      </Button>
    </div>
  );
}

function NotionPages({
  connectionId,
  purpose,
  busy,
  onChoose,
}: {
  connectionId: string;
  purpose: "import" | "parent";
  busy: boolean;
  onChoose: (page: NotionPageChoice) => void;
}) {
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<NotionPageChoice[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [failed, setFailed] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    const ask = ++asked.current;
    const timer = setTimeout(() => {
      setFailed("");
      searchNotionPages(connectionId, query)
        .then((found) => {
          if (ask !== asked.current) return;
          setPages(found.pages);
          setCursor(found.cursor);
        })
        .catch((error: Error) => ask === asked.current && setFailed(error.message));
    }, query ? 250 : 0);
    return () => clearTimeout(timer);
  }, [connectionId, query]);

  const more = () => {
    const ask = asked.current;
    void searchNotionPages(connectionId, query, cursor).then((found) => {
      if (ask !== asked.current) return;
      setPages((current) => [...(current ?? []), ...found.pages]);
      setCursor(found.cursor);
    }).catch((error: Error) => setFailed(error.message));
  };

  return (
    <div className="cloud-link-pages">
      <SearchField
        label={purpose === "import" ? "Find a Notion page" : "Find the page to put it under"}
        value={query}
        onChange={setQuery}
        autoFocus
      />
      <p className="cloud-link-quiet">
        {purpose === "import"
          ? "Pages you shared with Spectra in Notion."
          : "The new page goes inside the one you pick. Only pages you shared with Spectra are here."}
      </p>
      {failed ? <p className="cloud-link-problem" role="alert">{failed}</p> : null}
      {pages === null && !failed ? (
        <p className="cloud-link-note"><Loader2 className="size-4 animate-spin" /> Looking in Notion…</p>
      ) : pages && !pages.length ? (
        <p className="cloud-link-note">
          {query ? "No shared page has that title." : "No pages are shared with Spectra yet. Share one from Notion's ··· menu under Connections."}
        </p>
      ) : (
        <ul className="cloud-link-list" aria-label="Notion pages">
          {(pages ?? []).map((page) => (
            <li key={page.id}>
              <button
                type="button"
                className="cloud-link-row"
                disabled={busy}
                aria-busy={busy && chosen === page.id}
                onClick={() => {
                  setChosen(page.id);
                  onChoose(page);
                }}
              >
                <span className="cloud-link-row-icon" aria-hidden>{page.icon ?? "📄"}</span>
                <span className="cloud-link-row-title">{page.title}</span>
                {busy && chosen === page.id ? <Loader2 className="size-4 animate-spin" /> : (
                  <span className="cloud-link-row-detail">{purpose === "import" ? "Bring in" : "Put it here"}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {cursor ? <Button variant="ghost" onClick={more} disabled={busy}>Show more</Button> : null}
    </div>
  );
}
