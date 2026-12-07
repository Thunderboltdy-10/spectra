"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { ExternalLink, Link2, RefreshCw, X } from "@/components/icons/glyph-icons";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toast";
import { WorkbarMenuAction } from "../components/artifact-workbar";
import { useAuthedArgs } from "../data/use-authed-args";
import { cueFromBinding } from "../sync/states";
import { CloudLinkDialog, type CloudLinkIntent } from "./cloud-link-dialog";
import { KINDS_FOR_TYPE, KIND_NAME, bindingStatus, type CloudBinding, type CloudKind } from "./cloud-links";
import { syncNowFailure } from "../sync/manual-sync";

/*
 * A work's links to Notion and Google, in its More menu: where each one is,
 * how it stands, and the few things to do about it. The owner's alone; a
 * shared work's readers never see someone else's accounts.
 */

type Work = { _id: string; blueprintKey: string; title: string };

/** The links of a work and the menu's dialogs. Call once per open work. */
export function useCloudLinks(work: Work, owner: boolean) {
  const fits = owner && Boolean(KINDS_FOR_TYPE[work.blueprintKey]?.length);
  const bindings = useQuery(api.cloudConnections.forWork, useAuthedArgs(fits ? { workId: work._id as never } : "skip", "account")) as
    | CloudBinding[]
    | undefined;
  const opened = useMutation(api.cloudConnections.opened);
  const syncNow = useMutation(api.cloudConnections.syncNow);
  const unlink = useMutation(api.cloudConnections.unlink);
  const [intent, setIntent] = useState<CloudLinkIntent | null>(null);
  const [leaving, setLeaving] = useState<CloudBinding | null>(null);
  const [pending, setPending] = useState(false);
  const checked = useRef<string | null>(null);

  // Opening a linked work asks each link once whether the other side moved: a missed webhook still shows up.
  useEffect(() => {
    if (!bindings?.length || checked.current === work._id) return;
    checked.current = work._id;
    void opened({ workId: work._id as never }).catch(() => undefined);
  }, [bindings?.length, opened, work._id]);

  const links = bindings ?? [];
  const linkedKinds = links.map((binding) => binding.kind);
  const open = (kind?: CloudKind) =>
    setIntent({ mode: "export", workId: work._id, blueprintKey: work.blueprintKey, title: work.title, linked: linkedKinds, kind });
  const more = (KINDS_FOR_TYPE[work.blueprintKey] ?? []).some((kind) => !linkedKinds.includes(kind));

  const items = fits ? (
    <>
      {links.map((binding) => (
        <WorkbarMenuAction
          key={binding._id}
          disabled={!binding.externalUrl}
          title={binding.lastError && binding.state === "parked" ? binding.lastError : binding.externalTitle}
          onSelect={() => binding.externalUrl && window.open(binding.externalUrl, "_blank", "noopener")}
        >
          <ExternalLink className="h-4 w-4" />
          <span className="cloud-link-menu-label">
            Open in {KIND_NAME[binding.kind]}
            <span className="cloud-link-menu-status" data-sync-state={cueFromBinding(binding).state} data-tone={cueFromBinding(binding).state === "needs-you" || cueFromBinding(binding).state === "no-access" ? "warning" : undefined}>
              {bindingStatus(binding)}
            </span>
          </span>
        </WorkbarMenuAction>
      ))}
      {links.length ? (
        <WorkbarMenuAction
          onSelect={() =>
            void syncNow({ workId: work._id as never })
              .then(() => toast.success("Syncing now."))
              .catch((error) => toast.error(syncNowFailure(error, "Sync couldn't start. Try again.")))
          }
        >
          <RefreshCw className="h-4 w-4" /> Sync now
        </WorkbarMenuAction>
      ) : null}
      {more ? (
        <WorkbarMenuAction onSelect={() => open()}>
          <Link2 className="h-4 w-4" /> {links.length ? "Sync with another place…" : "Sync with Notion or Google…"}
        </WorkbarMenuAction>
      ) : null}
      {links.map((binding) => (
        <WorkbarMenuAction key={`${binding._id}-stop`} onSelect={() => setLeaving(binding)}>
          <X className="h-4 w-4" /> Stop syncing with {KIND_NAME[binding.kind]}
        </WorkbarMenuAction>
      ))}
    </>
  ) : null;

  const dialogs = fits ? (
    <>
      <CloudLinkDialog intent={intent} onClose={() => setIntent(null)} />
      <ConfirmDialog
        open={leaving !== null}
        title={leaving ? `Stop syncing with ${KIND_NAME[leaving.kind]}?` : ""}
        detail={
          leaving
            ? `Spectra keeps its copy, with the latest from ${KIND_NAME[leaving.kind]}${leaving.externalTitle ? `, and “${leaving.externalTitle}” stays in ${KIND_NAME[leaving.kind]}` : ""}. Changes stop going between them.`
            : ""
        }
        confirmLabel="Stop syncing"
        pending={pending}
        onCancel={() => setLeaving(null)}
        onConfirm={() => {
          if (!leaving) return;
          setPending(true);
          void unlink({ bindingId: leaving._id as never, lastCopy: true })
            .then(() => toast.success(`Stopped syncing with ${KIND_NAME[leaving.kind]}.`))
            .catch(() => toast.error("That didn't work. Try again."))
            .finally(() => {
              setPending(false);
              setLeaving(null);
            });
        }}
      />
    </>
  ) : null;

  return { items, dialogs, links };
}
