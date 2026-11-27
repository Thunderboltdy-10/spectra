"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { Icon } from "@/components/icons";
import { Switch } from "@/components/ui/switch";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { FolderView } from "./devices-model";

/*
 * One synced folder up close: where it is, what stops it if anything does,
 * and whether files added to it later come into Spectra by themselves. The
 * rule is the account's until it is changed here; a folder can go back to
 * following it. Read only while open, so a closed folder costs nothing.
 */
export function FolderDetails({ folder, computer }: { folder: FolderView; computer: string }) {
  const mountId = folder.mountId as Id<"bridgeMounts"> | undefined;
  const policy = useQuery(api.syncPolicy.effective, mountId ? { mountId } : "skip");
  const setNewFiles = useMutation(api.syncPolicy.setFolderNewFiles);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const own = policy?.source?.kind === "mount";
  // With no choice made anywhere, new files come in by themselves.
  const on = policy ? policy.source?.kind === "default" || policy.discovery === "auto" : true;

  const run = async (action: () => Promise<unknown>) => {
    setSaving(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const key = () => `folder-new-files:${mountId}:${crypto.randomUUID()}`;

  return (
    <div className="folder-facts">
      <p className="folder-fact" title={folder.path}>
        <Icon name="devices" size={14} />
        <span className="min-w-0 truncate">
          {folder.path}
          <span className="text-[var(--text-tertiary)]">, on {computer}</span>
        </span>
      </p>
      {folder.sameAs ? (
        <p className="folder-fact">
          <Icon name="link" size={14} />
          <span className="min-w-0">
            The same folder as on {folder.sameAs.computer}
            {folder.sameAs.byHand ? ", linked by you" : ", kept on both by its cloud drive"}. Its files are in Spectra once, and a change on either computer reaches the other.
          </span>
        </p>
      ) : folder.alsoOn ? (
        <p className="folder-fact">
          <Icon name="devices" size={14} />
          <span className="min-w-0">
            {folder.alsoOn} also syncs a folder called {folder.name}. If it is the same one, choose Treat as one in Overview so its files come in once.
          </span>
        </p>
      ) : null}
      {folder.tone === "attention" && folder.detail ? (
        <p className="folder-fact" data-problem>
          <Icon name="problem" size={14} />
          <span className="min-w-0">{folder.detail}</span>
        </p>
      ) : null}
      {folder.kind !== "file" && mountId ? (
        <div className="folder-rule">
          <div className="min-w-0 flex-1">
            <p className="folder-rule-title">New files sync by themselves</p>
            <p className="folder-rule-about">
              {on ? "A file added to this folder comes into Spectra on its own." : "New files here wait until you pick them with Add."}
              {own ? " Set for this folder only. " : " Follows your choice for all folders."}
              {own ? (
                <button
                  type="button"
                  className="folder-rule-follow"
                  disabled={saving}
                  onClick={() => void run(() => setNewFiles({ mountId, newFiles: "follow", idempotencyKey: key() }))}
                >
                  Follow my choice for all folders
                </button>
              ) : null}
            </p>
            {failed ? <p className="folder-rule-about" role="alert">That didn&apos;t save. Try again.</p> : null}
          </div>
          <Switch
            aria-label={`New files in ${folder.name} sync by themselves`}
            checked={on}
            disabled={!policy || saving}
            onCheckedChange={(next) => {
              void run(() => setNewFiles({ mountId, newFiles: next ? "on" : "off", idempotencyKey: key() }));
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
