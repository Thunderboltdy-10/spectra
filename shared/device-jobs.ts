/*
 * Jobs a run asks the person's own device to do (docs/ai/HARNESS.md, "Jobs on the
 * device"): Python, drawing a page, an export, a print. The run asks
 * (device-jobs/ask.ts), one open page of theirs takes the job and answers
 * (device-jobs/at-work.tsx), and convex/deviceJobs.ts holds it in between.
 */

/** `build`: code checked, or built to be published. `python`: sealed Python. `draw`: slides, document pages or boards as pictures. `export`: an artifact as a file. `print`: the same, to the printer. */
export const DEVICE_JOB_KINDS = ["build", "python", "draw", "export", "print"] as const;
export type DeviceJobKind = (typeof DEVICE_JOB_KINDS)[number];

export type DeviceJobState = "waiting" | "doing" | "done" | "failed" | "stopped";

/** What differs between the kinds. */
export const DEVICE_JOBS: Record<DeviceJobKind, {
  /** How long the work itself may take on the device. */
  workMs: number;
  /** Only a page the person is looking at can do it. */
  seen?: true;
  /** The server can do it too, sealed, as the last resort: a run doesn't wait long for a device. */
  elsewhere?: true;
  /** What it is, for the sentence that says nothing could do it. */
  what: string;
}> = {
  build: { workMs: 60_000, elsewhere: true, what: "build that" },
  python: { workMs: 150_000, what: "run Python" },
  draw: { workMs: 60_000, what: "draw that" },
  export: { workMs: 180_000, what: "make that file" },
  print: { workMs: 180_000, seen: true, what: "print that" },
};

/** An open page takes a job within a second or two, a page in the background a little later. After this nobody is there. */
export const TAKEN_WITHIN_MS = 6_000;
/** Spectra for desktop is asked to come and do it when no page took it by then. It opens out of sight, which takes a moment. */
export const DESKTOP_ASKED_AFTER_MS = 1_500;
export const DESKTOP_WITHIN_MS = 20_000;
/** The same two for what the server can do as well. */
export const TAKEN_SOON_MS = 2_500;
export const DESKTOP_SOON_MS = 12_000;
/** The page at work says so this often. A browser slows a page in the background to once a minute. */
export const STILL_EVERY_MS = 20_000;
/** Quiet for this long, it is gone, and the job is handed on. A page that closes says so at once. */
export const QUIET_MS = 75_000;
/** A job is handed on at most this often: one that ends every page it runs in must not go round. */
export const TURNS = 3;
/** Whatever happens, a job is over by then. Below the five minutes a tool has. */
export const OVER_AFTER_MS = 280_000;

/** Input and answer as text, below what a row holds. What is larger goes along as a file. */
export const MOST_INPUT_CHARS = 200_000;
export const MOST_ANSWER_CHARS = 400_000;
export const MOST_FILES = 24;
export const MOST_FILE_BYTES = 60 * 1024 * 1024;
export const MOST_BYTES = 120 * 1024 * 1024;
/** This many waiting or at work at once is a loop, not a person. */
export const MOST_AT_ONCE = 40;

/** A file that goes to the device or comes back from it. */
export type DeviceFile = { name: string; mediaType: string; url: string; bytes: number };

/** Something the job read, for the person: an artifact by its title, an attachment by its name. */
export type JobRead = { title: string; id?: string };

/** What a page is given to do. */
export type DeviceWork = {
  id: string;
  turn: number;
  kind: DeviceJobKind;
  title: string;
  input: unknown;
  files: DeviceFile[];
  /** It is over by then. */
  until: number;
};

/** A name as a file can have it: no folders, no control characters. */
export function deviceFileName(name: string, fallback = "file") {
  const plain = name.replace(/[\\/\u0000-\u001f\u007f<>:"|?*]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  return plain.slice(-120) || fallback;
}

/** The sentence for the model when no device took the job. */
export const nobodyThere = (kind: DeviceJobKind) =>
  `Not done: none of the person's devices has Spectra open now, and only a device can ${DEVICE_JOBS[kind].what}. Don't try it again in this reply. Go on without it, say plainly what is missing, and that it works once Spectra is open in a browser or Spectra for desktop is running.`;
