"use client";

import { useEffect, useState } from "react";
import { IssueEntry, IssueMark } from "@/components/ui/issue-mark";
import { StudioNote, StudioNoteSlot } from "../components/studio-note";
import { useProductOnline } from "./use-product-online";

/*
 * One product-wide offline sentence (UX-3, R16), in AppShell chrome so every
 * page shares the same truth. It floats for a moment each time the device
 * goes offline, then lives as a mark beside Spectra's name in the rail.
 */

const OFFLINE_TITLE = "You're offline";
const OFFLINE_DETAIL = "You can keep editing open work. Anything that needs the internet waits until you're back.";

/** Each time the device goes offline is a new note, so it floats again. */
let episode = 0;
let wasOnline = true;

export function ProductOfflineBanner() {
  const online = useProductOnline();
  const [id, setId] = useState(episode);
  useEffect(() => {
    if (!online && wasOnline) {
      episode += 1;
      setId(episode);
    }
    wasOnline = online;
  }, [online]);
  if (online) return null;
  return (
    <div className="app-notes">
      <StudioNoteSlot slot={undefined}>
        <StudioNote artifactId="app" identity={`offline:${id}`} tone="warning">
          <strong>{OFFLINE_TITLE}.</strong> {OFFLINE_DETAIL}
        </StudioNote>
      </StudioNoteSlot>
    </div>
  );
}

/** The mark beside Spectra's name while the device is offline. */
export function OfflineMark({ className }: { className?: string }) {
  const online = useProductOnline();
  if (online) return null;
  return (
    <IssueMark tone="warning" size="xs" label={OFFLINE_TITLE} className={className}>
      <IssueEntry title={OFFLINE_TITLE}>{OFFLINE_DETAIL}</IssueEntry>
    </IssueMark>
  );
}
