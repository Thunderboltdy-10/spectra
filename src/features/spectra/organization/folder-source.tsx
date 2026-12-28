"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { toast } from "@/components/ui/toast";
import { asideTotal } from "@/lib/connectors/bulk-folders";
import { connectionHref } from "../connections/model";
import { AsideDialog } from "../sync/aside-dialog";
import type { ConnectedSource } from "./connected-section";
import { RouteSwitch, WriterChoice, originWords } from "./source-origin";
import type { TreeNode } from "./tree-client";

/*
 * Where the open folder comes from, behind the source's icon beside its name:
 * what it syncs with, which way changes are saved, what stayed out, and the
 * way to Connections. Kept off the page itself, so opening a folder never
 * moves its contents when this is known a moment later.
 */
export function FolderSource({ node, source, disconnected, onRemove }: {
  node: TreeNode;
  /** The connection, when the row already names it: the icon stands at once. */
  source?: ConnectedSource;
  /** Its account is gone: what is here is the last copy. */
  disconnected?: ConnectedSource;
  onRemove: () => void;
}) {
  const nodeId = node.nodeId as Id<"orgNodes">;
  const origin = useQuery(api.sources.forNode, { nodeId });
  const [open, setOpen] = useState(false);
  const aside = useQuery(api.asideFolders.list, open ? { nodeId } : "skip");
  const [choosing, setChoosing] = useState<string | null>(null);
  const words = origin ? originWords(origin) : null;
  const glyph = disconnected?.glyph ?? words?.glyph ?? source?.glyph;
  if (!glyph) return null;
  const says = disconnected ? `${disconnected.name} is disconnected` : (words?.says ?? `Synced with ${source!.name}`);
  // The top of a synced folder, still called what it is called at the source: its name already says it.
  const place = words?.place && words.place !== node.name ? words.place : null;
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <IconButton icon={glyph} size="compact" tooltipSide="bottom" label={says} className={disconnected ? "text-[var(--warning)]" : undefined} />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-4" aria-label="Where this folder comes from">
          <div className="folder-source">
            <div>
              <p className="folder-source-says">{says}</p>
              {place ? <p className="folder-source-place">{origin?.moved ? "At the source in " : "At the source: "}{place}</p> : null}
            </div>
            {disconnected ? (
              <Disconnected node={node} source={disconnected} onRemove={() => { setOpen(false); onRemove(); }} />
            ) : (
              <>
                {aside ? (
                  <p>
                    {asideTotal(aside.folders)} stayed out as source material.{" "}
                    <button type="button" className="origin-go" onClick={() => { setOpen(false); setChoosing(aside.mountId); }}>
                      Choose what comes in
                    </button>
                  </p>
                ) : null}
                <div className="folder-source-acts">
                  {origin ? <WriterChoice origin={origin} /> : null}
                  {origin ? <RouteSwitch origin={origin} /> : null}
                  {words ? <Link href={words.href} className="origin-go">Show in Connections</Link> : null}
                </div>
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <AsideDialog subject={choosing ? { mountId: choosing } : null} onClose={() => setChoosing(null)} />
    </>
  );
}

function Disconnected({ node, source, onRemove }: { node: TreeNode; source: ConnectedSource; onRemove: () => void }) {
  const keep = useMutation(api.sourceMounts.keepInSpectra);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <p>{node.name} is kept in Spectra with its last copy. Anything you made inside it stays either way.</p>
      <div className="folder-source-acts">
        <Button asChild size="sm" variant="secondary">
          <Link href={connectionHref(source.key)}>Reconnect</Link>
        </Button>
        {source.key.startsWith("cloud:") ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              keep({ nodeId: node.nodeId as Id<"orgNodes"> })
                .then(() => toast.success(`${node.name} is now a Spectra folder.`))
                .catch(() => toast.error(`${node.name} still follows ${source.name}. Try again.`))
                .finally(() => setBusy(false));
            }}
          >
            Keep as a Spectra folder
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onRemove}>
          Remove
        </Button>
      </div>
    </>
  );
}
