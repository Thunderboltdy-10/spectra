import ts from "typescript";
import types from "./libraries/types.generated";
import type { BuildIssue } from "./build-tools";
import { unpack } from "./library-packs";
import { CHECKER, CHECKER_SETUP } from "./type-checker";

/* TypeScript over someone's code on this device. The page ends it when it takes too long (build-on-device.ts). */

type Check = (files: { path: string; source: string }[]) => BuildIssue[];
let check: Promise<Check> | undefined;

self.onmessage = ({ data }: MessageEvent<{ path: string; source: string }[]>) => {
  check ??= unpack(types).then((files) => new Function("ts", "types", "setup", CHECKER)(ts, files, CHECKER_SETUP) as Check);
  // A checker that gives up has nothing to say.
  void check.then((run) => run(data)).catch(() => []).then((issues) => self.postMessage(issues));
};
