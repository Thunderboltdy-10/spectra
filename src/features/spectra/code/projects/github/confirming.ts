import { questionHere } from "../ask-here";

/** The one-time yes to a computer working with the person's GitHub (docs/workspace/12-code.md, "GitHub"). */
export type YesTo = { id: string; name: string; /** When it was connected to the account. */ since: number };

export const confirming = questionHere<{ computer: YesTo }>(() => new Error("Nothing was sent: you haven’t confirmed that it’s you."));
