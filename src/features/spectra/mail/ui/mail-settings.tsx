"use client";

import { useState, type CSSProperties } from "react";
import { useMutation, useQuery } from "convex/react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../../convex/_generated/api";
import type { MailboxWire } from "../../../../../convex/mail";
import { boxInk } from "../ink";

/*
 * Mail settings (docs/workspace/05-mail.md, "The page"): a signature per
 * account, the account new emails go from, and inbox sorting, off until the
 * person switches it on.
 */

const words = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^[A-Z_]+:\s*/, "");

export function MailSettings({ open, boxes, onClose }: { open: boolean; boxes: readonly MailboxWire[]; onClose: () => void }) {
  const setMailbox = useMutation(api.mail.setMailbox);
  const setSorting = useMutation(api.mail.setSorting);
  const sorting = boxes.some((box) => box.sorting);
  const readable = boxes.some((box) => box.provider === "microsoft" && box.state === "active");
  const kept = useQuery(api.mailStore.status, open ? {} : "skip");
  const setKeep = useMutation(api.mailStore.setKeep);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="mail-settings max-w-[520px] gap-0 p-0">
        <header className="mail-settings-head">
          <DialogTitle className="mail-settings-title">Mail settings</DialogTitle>
          <DialogDescription className="mail-settings-quiet">Signatures go at the end of every new email. Change them any time.</DialogDescription>
        </header>
        <div className="mail-settings-body">
          {boxes.length ? (
            boxes.map((box) => (
              <section key={box.id} className="mail-settings-box" style={{ "--box-ink": boxInk(box.colour) } as CSSProperties}>
                <header>
                  <span className="mail-stripe" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    <b>{box.nickname}</b>
                    {box.nickname !== box.address ? <span> {box.address}</span> : null}
                  </span>
                  {box.isDefault ? (
                    <span className="mail-settings-default">
                      <Icon name="check" size={13} />
                      Sends new emails
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void setMailbox({ mailboxId: box.id, isDefault: true })
                          .then(() => toast.success(`New emails go from ${box.address}`))
                          .catch((error) => toast.error(words(error)))
                      }
                    >
                      Send from this one
                    </Button>
                  )}
                </header>
                <SignatureField
                  value={box.signature}
                  onSave={(signature) => setMailbox({ mailboxId: box.id, signature }).catch((error) => toast.error(words(error)))}
                />
              </section>
            ))
          ) : (
            <p className="mail-settings-quiet">Connect Outlook or Gmail first; its settings show up here.</p>
          )}
          {readable ? (
            <label className="mail-settings-sort">
              <span className="min-w-0 flex-1">
                <b>Sort my inbox with AI</b>
                <span>
                  The sender, subject and first lines of new emails go to Spectra&apos;s AI, which picks out the ones that ask you for something. They show
                  under Needs you. Of the emails already in your inbox, only the newest 10 are sorted.
                </span>
              </span>
              <Switch
                checked={sorting}
                aria-label="Sort my inbox with AI"
                onCheckedChange={(on) =>
                  void setSorting({ on })
                    .then(() => toast(on ? "Sorting new emails from now on" : "Sorting is off. What it kept is gone."))
                    .catch((error) => toast.error(words(error)))
                }
              />
            </label>
          ) : null}
          {kept?.readable ? (
            <label className="mail-settings-sort">
              <span className="min-w-0 flex-1">
                <b>Let Spectra read my email</b>
                <span>
                  Spectra keeps the words of the emails you receive, starting with the newest 10, so it can find an email when you ask, draft replies and
                  put the ones waiting on you in your morning brief. Pictures and files stay with your email provider. Switching this off deletes
                  what Spectra kept.
                </span>
              </span>
              <Switch
                checked={kept.on}
                aria-label="Let Spectra read my email"
                onCheckedChange={(on) =>
                  void setKeep({ on })
                    .then(() => toast(on ? "Spectra is reading your inbox" : "Spectra no longer keeps your email. What it kept is gone."))
                    .catch((error) => toast.error(words(error)))
                }
              />
            </label>
          ) : null}
        </div>
        <footer className="mail-settings-foot">
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function SignatureField({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <textarea
      className="mail-signature"
      value={text}
      rows={3}
      maxLength={2000}
      placeholder="Your signature, like your name and class"
      aria-label="Signature"
      onChange={(event) => setText(event.target.value)}
      onBlur={() => text !== value && onSave(text)}
    />
  );
}
