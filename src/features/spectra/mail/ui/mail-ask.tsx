"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { MailboxWire } from "../../../../../convex/mail";

/*
 * What Spectra may do with an inbox, asked once when it is connected
 * (docs/workspace/05-mail.md, "What Spectra may do"). Nothing happens by
 * itself before they answer. Mail shows it over the list, and Mail's settings
 * hold the same choices.
 */

export const NEVER_WORDS = "Spectra never sends or deletes an email. Only you do.";

/** The things Spectra may do by itself, in the words both places use. */
export const ALONE_CHOICES = [
  { key: "sorting", title: "Sort what comes in", words: "New emails are read by Spectra's AI, which marks the ones that need something from you." },
  { key: "replies", title: "Write replies ready", words: "When an email clearly expects an answer, one is waiting on it for you to read, change and send." },
] as const;

const failed = (error: unknown) => toast.error((error instanceof Error ? error.message : String(error)).replace(/^[A-Z_]+:\s*/, ""));

export function MailAsk({ boxes }: { boxes: readonly MailboxWire[] }) {
  const waiting = boxes.filter((box) => box.state === "active" && !box.asked);
  // One inbox at a time, so the answer is about the address it names.
  return waiting[0] ? <AskAbout key={waiting[0].id} box={waiting[0]} /> : null;
}

function AskAbout({ box }: { box: MailboxWire }) {
  const setAlone = useMutation(api.mailWork.setAlone);
  const setKeep = useMutation(api.mailStore.setKeep);
  const [reads, setReads] = useState(box.kept);
  const [may, setMay] = useState({ sorting: true, replies: true });
  const [saving, setSaving] = useState(false);

  async function save(choice: { sorting: boolean; replies: boolean }) {
    setSaving(true);
    try {
      if (reads !== box.kept) await setKeep({ mailboxId: box.id, on: reads });
      await setAlone({ mailboxId: box.id, on: reads && (choice.sorting || choice.replies), sorting: reads && choice.sorting, replies: reads && choice.replies });
    } catch (error) {
      failed(error);
      setSaving(false);
    }
  }

  return (
    <section className="mail-ask" aria-label="What Spectra may do with your email">
      <h3>What may Spectra do with {box.address}?</h3>
      <label>
        <span>
          <b>Read it to help you</b>
          <span>Find an email when you ask, answer from it, and say in your morning brief what waits for you.</span>
        </span>
        <Switch checked={reads} aria-label="Read it to help you" onCheckedChange={setReads} />
      </label>
      {ALONE_CHOICES.map(({ key, title, words }) => (
        <label key={key} data-off={!reads || undefined}>
          <span>
            <b>{title}</b>
            <span>{words}</span>
          </span>
          <Switch checked={reads && may[key]} disabled={!reads} aria-label={title} onCheckedChange={(on) => setMay((current) => ({ ...current, [key]: on }))} />
        </label>
      ))}
      <p>{NEVER_WORDS} You can change all of this in Mail settings.</p>
      <Button variant="primary" disabled={saving} onClick={() => void save(may)}>
        Save
      </Button>
    </section>
  );
}
