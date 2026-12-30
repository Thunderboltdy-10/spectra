import type { CloudProvider } from "../connectors/cloud-links";
import type { Gathering } from "./setup-finish";
import { DESKTOP_ON, NO_BRIEF, clockLabel, type SetupAnswers } from "./setup-script";

/*
 * What "Getting your Home ready" says (08): the things this person chose, one
 * line each, and what is still coming in. A line is there only for something
 * that was done or is really going on, never to fill the wait.
 */

export type HomeLine = { key: string; words: string; /** Still going on: the line waits for it. */ coming: boolean };
export type SetupAccount = { provider: CloudProvider; calendar: boolean };

/** Classes and spaces named one by one before the rest are counted. */
const NAMED = 3;
const ACCOUNT: Record<CloudProvider, string> = { google: "Google", microsoft: "Microsoft", notion: "Notion" };

export function homeLines(answers: SetupAnswers, gathering: Gathering, accounts: readonly SetupAccount[]): HomeLine[] {
  const lines: HomeLine[] = [];
  const done = (key: string, words: string) => void lines.push({ key, words, coming: false });
  const going = (key: keyof Gathering, words: string) => void (gathering[key] === "none" || lines.push({ key, words, coming: gathering[key] === "coming" }));

  const names = answers.library?.names ?? [];
  // One more than fits is named too: "1 more" says less than its name.
  const named = names.length === NAMED + 1 ? names : names.slice(0, NAMED);
  for (const name of named) done(`space:${name}`, `Setting up ${name}`);
  if (names.length > named.length) done("spaces", `Setting up ${names.length - named.length} more`);
  else if (!names.length && answers.library?.value) done("spaces", answers.library.value === "classes" ? "Setting up your classes" : "Setting up your spaces");

  for (const { provider, calendar } of accounts) done(`account:${provider}`, calendar ? `Adding your ${provider === "microsoft" ? "Outlook" : ACCOUNT[provider]} calendar` : `Connecting ${ACCOUNT[provider]}`);
  if (answers.desktop?.value === DESKTOP_ON) done("desktop", "Connecting this computer");
  const storage = answers.storage?.value;
  if (storage === "cloud") done("storage", "Keeping your work online");
  else if (storage === "device_backup" || storage === "device_only") done("storage", "Keeping your work on this computer");
  if (answers.model?.value) done("model", `Choosing ${answers.model.label} to think with`);
  if (answers.permissions?.value) done("permissions", `Setting what I may do to ${answers.permissions.label}`);
  if (answers.brief && answers.brief.value !== NO_BRIEF) done("brief-time", `Setting your morning brief for ${clockLabel(answers.brief.value)}`);

  going("school", "Bringing in your tasks from ManageBac");
  const from = answers.ai?.value.split(":")[0];
  going("memory", `Remembering what ${from === "Other" || !from ? "your other AI" : from} told me`);
  going("look", "Looking for what to start with");
  going("brief", "Writing your first brief");
  return lines;
}
