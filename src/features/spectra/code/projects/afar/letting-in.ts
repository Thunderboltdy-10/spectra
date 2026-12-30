import { questionHere } from "../ask-here";
import type { AfarLine } from "./line";

/*
 * The one-time yes for this device. The computer shows a window with a number;
 * this page shows the same number, so the person knows it is their own device
 * they say yes to. Until then nothing that needs it goes on.
 */

export type LettingIn = { computer: string; line: AfarLine; answer: (in_: boolean) => void };

/** The person left it, or it was a no: what they pressed simply doesn't happen. */
export class NotLetIn extends Error {
  constructor() {
    super("This device wasn’t let in on that computer.");
  }
}

const question = questionHere<{ computer: string; line: AfarLine }>(() => new NotLetIn());
export const { now: lettingIn, listen: onLettingIn, canShow: canLetIn } = question;
export const askToBeLetIn = (computer: string, line: AfarLine) => question.ask({ computer, line });
