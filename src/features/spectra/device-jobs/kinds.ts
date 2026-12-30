import type { DeviceFile, DeviceJobKind } from "../../../../shared/device-jobs";

/*
 * What an open page can do for a run (shared/device-jobs.ts). A kind is one
 * line here and a file of its own that is loaded only when a job of it comes.
 */

export type DeviceJobTask = {
  id: string;
  title: string;
  /** As the run asked it. It came from our own server, yet read it like anything from outside. */
  input: unknown;
  files: DeviceFile[];
  /** The bytes of one of `files`. */
  read: (file: DeviceFile) => Promise<Uint8Array>;
  /** The run was stopped, the page closes or the time is up: stop at once. */
  signal: AbortSignal;
};

export type DeviceJobResult = {
  /** Goes back to the run as JSON, 400,000 characters at most. */
  answer: unknown;
  /** Pictures and files that go back with it. */
  files?: Array<{ name: string; mediaType: string; bytes: Blob | Uint8Array }>;
};

/** Throw an Error with a plain sentence when it can't be done. The AI reads it, so it says what was wrong. */
export type DeviceJobHandler = (task: DeviceJobTask) => Promise<DeviceJobResult>;

/** Another page or device may manage what this one can't: it is handed on instead of failed. */
export class NotOnThisDevice extends Error {}

export const DEVICE_JOB_HANDLERS: Partial<Record<DeviceJobKind, () => Promise<DeviceJobHandler>>> = {
  build: () => import("../code/build-job").then(({ runBuildJob }) => runBuildJob),
  python: () => import("../compute/python/job").then(({ runPythonJob }) => runPythonJob),
  draw: () => import("../files/draw-job").then(({ runDrawJob }) => runDrawJob),
  export: () => import("../files/export-job").then(({ runExportJob }) => runExportJob),
  print: () => import("../files/export-job").then(({ runExportJob }) => runExportJob),
};
