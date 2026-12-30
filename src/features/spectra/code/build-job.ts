import type { DeviceJobHandler } from "../device-jobs/kinds";
import { buildProgramOnDevice, checkCodeOnDevice } from "./build-on-device";
import { normalizeCodeContent } from "./model";

/** A run's code, checked or built on this device (code/build-for-run.ts asks). */
export const runBuildJob: DeviceJobHandler = async ({ input, files, read, signal }) => {
  const asked = input as { what?: unknown; content?: unknown };
  const content = normalizeCodeContent(asked.content ?? (files[0] ? JSON.parse(new TextDecoder().decode(await read(files[0]))) : null));
  if (asked.what === "check") return { answer: await checkCodeOnDevice(content, signal) };
  const made = await buildProgramOnDevice(content, signal);
  if (!made.ok) return { answer: made };
  return { answer: { ok: true }, files: [{ name: "program.json", mediaType: "application/json", bytes: new Blob([JSON.stringify(made.build)]) }] };
};
