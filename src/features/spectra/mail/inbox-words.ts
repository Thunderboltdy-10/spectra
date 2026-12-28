import type { MailboxWire } from "../../../../convex/mail";

/** Addresses whose mail lives with Google, whatever account they sign in to. */
const GOOGLE_ADDRESS = /@(gmail|googlemail)\.com$/i;

/**
 * An Outlook inbox that is empty because nothing is ever sent to it: a
 * Microsoft account made with a Gmail address has a mailbox of its own, while
 * its emails go on arriving in Gmail.
 */
export function outlookKeptElsewhere(boxes: ReadonlyArray<Pick<MailboxWire, "provider" | "address" | "state">>) {
  const reads = boxes.filter((box) => box.state === "active");
  return reads.length > 0 && reads.every((box) => box.provider === "microsoft" && GOOGLE_ADDRESS.test(box.address)) ? reads[0]! : null;
}
