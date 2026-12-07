"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { Icon } from "@/components/icons";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { FolderView } from "./devices-model";
import { FolderRouteSwitch } from "../organization/source-origin";

/*
 * One synced folder up close, in as few words as it takes: where it is on
 * the computer (and on which other one, explained on hover), what stops it if
 * anything does, and one switch for whether files added later come in by
 * themselves. The switch follows the choice for all folders until it is
 * changed here; a folder can go back to following it. Read only while open,
 * so a closed folder costs nothing.
 */
export function FolderDetails({
  folder,
  computer,
}: {
  folder: FolderView;
  computer: string;
}) {
  const mountId = folder.mountId as Id<"bridgeMounts"> | undefined;
  const policy = useQuery(
    api.syncPolicy.effective,
    mountId ? { mountId } : "skip",
  );
  const setNewFiles = useMutation(api.syncPolicy.setFolderNewFiles);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const own = policy?.source?.kind === "mount";
  // With no choice made anywhere, new files come in by themselves.
  const on = policy
    ? policy.source?.kind === "default" || policy.discovery === "auto"
    : true;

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
  // Elsewhere the path is only the folder's name, which its heading already says.
  const pathShown = Boolean(folder.path) && folder.path !== folder.name;

  return (
    <div className="folder-facts">
      {pathShown || folder.sameAs || folder.alsoOn ? (
        <p className="folder-where">
          {pathShown ? (
            <span
              className="folder-where-path"
              title={`${folder.path}, on ${computer}`}
            >
              <Icon name="computer" size={13} />
              <span className="min-w-0 truncate">{folder.path}</span>
            </span>
          ) : null}
          {folder.sameAs ? (
            <Tooltip
              label={`The same folder as on ${folder.sameAs.computer}, ${folder.sameAs.byHand ? "linked by you" : "kept in step by its cloud drive"}. Its files are in Spectra once.`}
            >
              <span className="folder-also" tabIndex={0}>
                <Icon name="link" size={12} />
                Also on {folder.sameAs.computer}
              </span>
            </Tooltip>
          ) : folder.alsoOn ? (
            <Tooltip
              label={`${folder.alsoOn} syncs a folder called ${folder.name} too. If it is the same one, choose Treat as one in Overview so its files come in once.`}
            >
              <span className="folder-also" data-maybe tabIndex={0}>
                <Icon name="devices" size={12} />
                Maybe also on {folder.alsoOn}
              </span>
            </Tooltip>
          ) : null}
        </p>
      ) : null}
      {folder.kind !== "file" && folder.rootNodeId ? (
        <div className="folder-where folder-route">
          <FolderRouteSwitch nodeId={folder.rootNodeId} />
        </div>
      ) : null}
      {folder.tone === "attention" && folder.detail ? (
        <p className="folder-fact" data-problem>
          <Icon name="problem" size={14} />
          <span className="min-w-0">{folder.detail}</span>
        </p>
      ) : null}
      {folder.kind !== "file" && mountId ? (
        <div className="folder-rule">
          <Tooltip
            label={
              on
                ? "A file added to this folder comes into Spectra on its own."
                : "A file added here waits until you pick it with Add."
            }
            className="min-w-0 inline-flex"
          >
            <span className="folder-rule-title" tabIndex={0}>
              New files come in by themselves
            </span>
          </Tooltip>
          <span className="folder-rule-about">
            {own ? (
              <>
                This folder only.{" "}
                <button
                  type="button"
                  className="folder-rule-follow"
                  disabled={saving}
                  onClick={() =>
                    void run(() =>
                      setNewFiles({
                        mountId,
                        newFiles: "follow",
                        idempotencyKey: key(),
                      }),
                    )
                  }
                >
                  Use my usual choice
                </button>
              </>
            ) : (
              "Like all folders"
            )}
          </span>
          {failed ? (
            <span className="folder-rule-about" data-problem role="alert">
              Didn&apos;t save
            </span>
          ) : null}
          <Switch
            aria-label={`New files in ${folder.name} come in by themselves`}
            checked={on}
            disabled={!policy || saving}
            onCheckedChange={(next) => {
              void run(() =>
                setNewFiles({
                  mountId,
                  newFiles: next ? "on" : "off",
                  idempotencyKey: key(),
                }),
              );
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
