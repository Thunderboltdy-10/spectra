"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toast";
import { readConvexError } from "../../../../../shared/convex-error.mjs";
import { postSpectra, type SpectraSchoolMember } from "../../data/api";
import { ShareInvite } from "./share-invite";
import { ShareSendCopy } from "./share-send-copy";
import type { ShareLevel } from "./use-share-access";

/*
 * Sharing several artifacts with the same people in one go, asked the same
 * way as one (share-dialog.tsx). Who already has each one stays on that
 * artifact's own Share.
 */

const HOW = [
  { value: "copy" as const, label: "Send copies" },
  { value: "together" as const, label: "Edit together" },
];
const NOBODY: ReadonlySet<string> = new Set();

export function ShareSeveralDialog({ artifacts, onClose, beforeShare }: { artifacts: readonly { id: string; title: string }[]; onClose: () => void; beforeShare?: () => Promise<void> }) {
  const [how, setHow] = useState<"copy" | "together">("copy");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const invite = async (people: SpectraSchoolMember[], level: ShareLevel, message: string) => {
    setBusyKey("invite");
    const sent: SpectraSchoolMember[] = [];
    const failed: SpectraSchoolMember[] = [];
    let reason = "";
    try {
      await beforeShare?.();
      for (const person of people) {
        let reached = 0;
        for (const { id } of artifacts)
          try {
            await postSpectra({ action: "inviteShare", resourceType: "artifact", resourceId: id, inviteeAccountId: person.accountId, level, message: message.trim() || undefined });
            reached += 1;
          } catch (error) {
            reason ||= readConvexError(error).message || "Could not send the invitation.";
          }
        (reached ? sent : failed).push(person);
      }
      const who = sent.length === 1 ? sent[0]!.name : `${sent.length} people`;
      if (!sent.length) toast.error(reason);
      else if (reason) toast.warning(`Invited ${who}, but not to everything: ${reason}`);
      else toast.success(`Invited ${who} to ${artifacts.length} artifacts.`);
      return { sent, failed };
    } catch (error) {
      toast.error(readConvexError(error).message || "Could not send the invitation.");
      return undefined;
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="share-dialog max-w-[540px] gap-0 p-0">
        <header className="share-head">
          <DialogTitle className="share-head-title">Share {artifacts.length} artifacts</DialogTitle>
          <DialogDescription className="share-quiet">
            {how === "copy"
              ? "They get their own copies to read, keep and change. These stay yours."
              : "Invite people from your school to work in these with you. They open them once they accept."}
            {beforeShare ? " Some are kept on this computer now, so sharing moves them online." : null}
          </DialogDescription>
          <Segmented label="How to share" value={how} onChange={setHow} options={HOW} className="share-how" />
        </header>
        <div className="share-body" key={how}>
          {how === "copy" ? (
            <ShareSendCopy artifactIds={artifacts.map(({ id }) => id)} beforeShare={beforeShare} />
          ) : (
            <ShareInvite access={{ busyKey, invite }} hasAccess={NOBODY} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
