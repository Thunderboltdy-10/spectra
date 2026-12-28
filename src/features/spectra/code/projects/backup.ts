"use client";

import { useConvex } from "convex/react";
import { useCallback, useEffect, useMemo } from "react";
import { accountStorageRevision, assertAccountStorageRevision } from "@/lib/account-storage-scope";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { loadBridgeStatusCache } from "../../bridge/client";
import { storedBytes, type StoredBytes } from "../../bridge/device-backup";
import { base64ToBytes } from "../../collaboration/device-bytes";
import { askCode, type CodeProject } from "./protocol";

/*
 * A project's backup. Spectra for desktop decides what is in it and makes the
 * packs; the page carries them to the person's account, and back to a computer
 * that asks for them. What is in a pack is never looked at here.
 */

export type BackupServer = {
  uploadUrl: () => Promise<string>;
  record: (pack: StoredBytes & { bytes: number; files: number; begins: boolean; ends: boolean; computerName?: string }) => Promise<unknown>;
};

const CHECK_MS = 15 * 60_000;
const FAILED = "The backup didn’t finish. It is tried again later.";

export const backupDue = (project: CodeProject, everyHours: number, now = Date.now()) =>
  Boolean(project.library && project.backup) && now - (project.backup?.at ?? 0) >= everyHours * 60 * 60_000;

export async function backUpProject(projectId: string, server: BackupServer, ask = askCode, send: typeof fetch = fetch): Promise<"saved" | "same"> {
  const revision = accountStorageRevision();
  const computerName = loadBridgeStatusCache()?.deviceName || undefined;
  for (let begin = true; ; begin = false) {
    const pack = await ask("pack", { projectId, begin });
    if (pack.is === "same") return "same";
    const url = await server.uploadUrl();
    // Another account took over this browser meanwhile: nothing more goes anywhere.
    assertAccountStorageRevision(revision);
    const bytes = base64ToBytes(pack.pack);
    const upload = await send(url, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes });
    assertAccountStorageRevision(revision);
    if (!upload.ok) throw new Error(FAILED);
    await server.record({ ...(await storedBytes(upload)), bytes: bytes.byteLength, files: pack.files, begins: pack.begins, ends: pack.ends, ...(computerName ? { computerName } : {}) });
    if (pack.ends) break;
  }
  await ask("packed", { projectId });
  return "saved";
}

/** Backs up one project now. One page at a time does it. */
export function useBackUp() {
  const convex = useConvex();
  return useCallback(
    (project: CodeProject) => {
      const artifactId = project.library as Id<"spectraArtifacts">;
      return navigator.locks.request(`spectra:code:backup:${project.id}`, () =>
        backUpProject(project.id, {
          uploadUrl: () => convex.mutation(api.codeBackups.uploadUrl, { artifactId }),
          record: ({ storageId, receipt, ...pack }) =>
            convex.mutation(api.codeBackups.record, { artifactId, ...pack, ...(receipt ? { receipt } : { storageId: storageId as Id<"_storage"> }) }),
        }),
      );
    },
    [convex],
  );
}

/** Backs up the projects that have one as often as the person chose for the rest of their Library, while the page is open. */
export function useBackups(projects: readonly CodeProject[]) {
  const convex = useConvex();
  const backUp = useBackUp();
  const kept = useMemo(() => projects.filter((project) => project.library && project.backup), [projects]);
  useEffect(() => {
    if (!kept.length) return;
    let left = false;
    const check = async () => {
      const { backupEveryHours } = await convex.query(api.deviceWorks.settings, {});
      for (const project of kept) if (!left && backupDue(project, backupEveryHours)) await backUp(project).catch(() => undefined);
    };
    const run = () => void check().catch(() => undefined);
    const first = window.setTimeout(run, 5_000);
    const later = window.setInterval(run, CHECK_MS);
    return () => {
      left = true;
      window.clearTimeout(first);
      window.clearInterval(later);
    };
  }, [kept, convex, backUp]);
}

export type LatestBackup = { at: number; files: number; computerName: string | null; packs: (string | null)[] };

/** Into a new folder, in the place the person picks on this computer. Null when they pick none. */
export async function bringBack(name: string, backup: LatestBackup, ask = askCode, get: typeof fetch = fetch): Promise<CodeProject | null> {
  const { id } = await ask("bring-back", { name });
  if (!id) return null;
  for (const url of backup.packs) {
    const response = url ? await get(url) : null;
    if (!response?.ok) throw new Error("The backup couldn’t be downloaded. Try again.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = "";
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    await ask("bring-pack", { id, pack: btoa(binary) });
  }
  return (await ask("bring-done", { id })).project;
}
