import { openCloudUpload } from "../connectors/cloud-links";
import type { MadeFile } from "./export-works";

/*
 * A made file put into the person's own Google Drive or OneDrive. Spectra's
 * server only asks the service for a place to put it (it holds the sign-in);
 * the file itself goes from this device straight to the service.
 */

export type CloudService = "google" | "onedrive";
export const SERVICE_NAME: Record<CloudService, string> = { google: "Google Drive", onedrive: "OneDrive" };

/** OneDrive takes a large file in pieces, each a multiple of 320 KB. */
const PIECE = 320 * 1024 * 32;

const answered = async (response: Response) => (await response.json().catch(() => ({}))) as { webViewLink?: string; webUrl?: string; error?: { message?: string } };

export async function sendFile(service: CloudService, file: MadeFile, options: { connectionId?: string; signal?: AbortSignal } = {}): Promise<string> {
  const { signal } = options;
  const { uploadUrl } = await openCloudUpload({ service, name: file.name, mediaType: file.mediaType, size: file.bytes.byteLength, connectionId: options.connectionId });
  const failed = (status?: number) =>
    new Error(status === 507 || status === 403 ? `${SERVICE_NAME[service]} didn’t take “${file.name}”. It may be full.` : `“${file.name}” didn’t reach ${SERVICE_NAME[service]}. Check your connection, then try again.`);
  const put = async (from: number, to: number) => {
    let response: Response;
    try {
      response = await fetch(uploadUrl, {
        method: "PUT",
        signal,
        headers: service === "google" ? { "content-type": file.mediaType } : { "content-range": `bytes ${from}-${to - 1}/${file.bytes.byteLength}` },
        body: file.bytes.subarray(from, to) as unknown as BodyInit,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw failed();
    }
    if (!response.ok) throw failed(response.status);
    return answered(response);
  };
  let answer: Awaited<ReturnType<typeof answered>> = {};
  if (service === "google") answer = await put(0, file.bytes.byteLength);
  else for (let from = 0; from < file.bytes.byteLength; from += PIECE) answer = await put(from, Math.min(file.bytes.byteLength, from + PIECE));
  const url = answer.webViewLink ?? answer.webUrl;
  if (!url || !/^https:\/\//i.test(url)) throw failed();
  return url;
}
