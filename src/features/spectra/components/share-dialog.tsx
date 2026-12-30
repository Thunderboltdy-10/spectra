"use client";

import { useMemo, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import { ShareSendCopy } from "./share/share-send-copy";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useKeepsOnComputer, useKeptOnComputer } from "../places/bring-online";
import { ShareInvite } from "./share/share-invite";
import { ShareLink } from "./share/share-link";
import { ShareWorkspaceWorks } from "./share/share-workspace";
import { ShareEveryoneCanEdit, ShareInherited, SharePeople, ShareRequests, everyoneCanEdit } from "./share/share-people";
import { useShareAccess, type ShareableResourceType } from "./share/use-share-access";

/*
 * Sharing one workspace, work or agent. An artifact asks one question first
 * (11-sharing.md): Send a copy, the default, gives people the artifact as it
 * is now to keep; Edit together invites them into this one, the owner's. A
 * workspace or an agent is always shared together. Invited people choose
 * whether to accept, so nothing lands in their Library unasked.
 */

type How = "copy" | "together";
const HOW_OPTIONS = [
  { value: "copy" as const, label: "Send a copy" },
  { value: "together" as const, label: "Edit together" },
];

const NOUN: Record<ShareableResourceType, string> = { workspace: "space", artifact: "artifact", agent: "agent", folder: "folder", work: "work" };

export function ShareDialog({
  open,
  resourceType,
  resourceId,
  title,
  onClose,
  onChanged,
  beforeShare,
}: {
  open: boolean;
  resourceType: ShareableResourceType;
  resourceId: string;
  title: string;
  onClose: () => void;
  onChanged?: () => void | Promise<void>;
  /** A work kept on this computer: it moves online with the first invitation or link, and the dialog says so first. */
  beforeShare?: () => Promise<void>;
}) {
  const canCopy = resourceType === "artifact";
  const [how, setHow] = useState<How>(canCopy ? "copy" : "together");
  const together = !canCopy || how === "together";
  const access = useShareAccess({ open: open && together, resourceType, resourceId, onChanged, beforeShare });
  const hasAccess = useMemo(
    () => new Set(access.shares.flatMap((share) => (share.account ? [share.account.accountId] : []))),
    [access.shares],
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="share-dialog max-w-[540px] gap-0 p-0">
        <header className="share-head">
          <DialogTitle className="share-head-title">Share {title}</DialogTitle>
          <DialogDescription className="share-quiet">
            {resourceType === "workspace"
              ? "Invite people from your school. Once they accept, what you share in it shows in their Library, inside their own class when it is the same one."
              : resourceType === "folder"
              ? "Invite people from your school. Once they accept they can open everything in this folder, and what you add to it later. Right click anything in it to keep it private."
              : resourceType === "work"
              ? "Invite people from your school. Once they accept they have this work on their own Home, with its page and its artifacts. Your chat stays yours, and they get their own."
              : !together
                ? "They get their own copy to read, keep and change. This one stays yours."
                : `Invite people from your school to work in this ${NOUN[resourceType]} with you. They open it once they accept; you choose who can edit.`}
            {resourceType === "folder" || resourceType === "work" || resourceType === "workspace" ? <GoesOnline type={resourceType === "workspace" ? "space" : resourceType} id={resourceId} /> : null}
            {beforeShare ? " It is kept on this computer now, so sharing it moves it online for them to open." : null}
          </DialogDescription>
          {canCopy ? <Segmented label="How to share" value={how} onChange={setHow} options={HOW_OPTIONS} className="share-how" /> : null}
        </header>
        {!together ? (
          <div className="share-body" key="copy">
            <ShareSendCopy artifactIds={[resourceId]} beforeShare={beforeShare} />
          </div>
        ) : (
        <div className="share-body" key="together">
          <ShareInvite access={access} hasAccess={hasAccess} defaultLevel={everyoneCanEdit(access) ? "modify" : "read"} />
          <ShareRequests access={access} />
          <SharePeople access={access} />
          <ShareEveryoneCanEdit access={access} resourceType={resourceType} resourceId={resourceId} />
          {resourceType === "workspace" ? (
            <ShareWorkspaceWorks workspaceId={resourceId} access={access} level={everyoneCanEdit(access) ? "modify" : "read"} />
          ) : null}
          {resourceType === "artifact" || resourceType === "agent" ? <ShareInherited access={access} /> : null}
          {resourceType === "folder" || resourceType === "work" ? null : <ShareLink access={access} space={resourceType === "workspace"} />}
        </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** What is kept on this computer in it goes online with the first person in it, which is said before anyone is invited. */
function GoesOnline({ type, id }: { type: "folder" | "work" | "space"; id: string }) {
  const kept = useKeptOnComputer(type, id);
  const count = kept?.held.length ?? 0;
  const keeps = useKeepsOnComputer();
  if (!count) return keeps ? <> What {type === "space" ? "you share" : "you put"} in it goes online, so they can open it.</> : null;
  return (
    <>
      {" "}
      {count === 1 ? `${kept!.held[0]!.title} is` : `${count} artifacts in it are`} kept on your computer now, so sharing moves {count === 1 ? "it" : "them"} online for them to open. So does what {type === "space" ? "you share" : "you put"} in it later.
    </>
  );
}
