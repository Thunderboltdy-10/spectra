import { NextRequest, NextResponse } from "next/server";
import * as z from "zod";
import type { Id } from "../../../../../../../convex/_generated/dataModel";
import { fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { sniffOfficeRasterMedia } from "@/features/spectra/lenses/office-media";
import { readFamilyPackage, type FamilyPackage } from "@/features/spectra/lenses/onenote/package";
import { openFamily } from "@/features/spectra/lenses/onenote/board";
import { sha256Payload } from "@/features/spectra/lenses/docx-lens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({
  artifactId: z.string().min(1),
  sha: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  // A picture the board has not learnt the hash of yet, by its OneNote object key.
  object: z.string().regex(/^[a-f0-9]{16}$/).optional(),
}).refine((input) => Boolean(input.sha) !== Boolean(input.object));

/** The last families read, by payload hash: a page of pictures asks for each. */
const recent = new Map<string, FamilyPackage>();
function remember(hash: string, pkg: FamilyPackage) {
  recent.delete(hash);
  recent.set(hash, pkg);
  while (recent.size > 4) recent.delete(recent.keys().next().value!);
}

/** The picture an object holds in a family, when OneNote has downloaded it. */
function pictureSha(pkg: FamilyPackage, object: string) {
  for (const node of openFamily(pkg).content.nodes) {
    if (node.type !== "image" || node.provenance?.sourceId !== object) continue;
    const sha = (node.content as { nativeBlob?: unknown }).nativeBlob;
    return typeof sha === "string" ? sha : undefined;
  }
  return undefined;
}

async function blob(workId: Id<"spectraArtifacts">, wanted: { sha?: string; object?: string }) {
  // Authorization is the payload query's: it answers only for someone who may read the work.
  for (const prefer of ["local-latest", "cloud"] as const) {
    const truth = await fetchVerifiedNativePayload(workId, prefer).catch(() => undefined);
    if (!truth) continue;
    const pkg = recent.get(truth.truth.hash) ?? readFamilyPackage(truth.payload);
    remember(truth.truth.hash, pkg);
    const sha = wanted.sha ?? pictureSha(pkg, wanted.object!);
    const bytes = sha ? pkg.blobs.get(sha) : undefined;
    if (sha && bytes) return { sha, bytes };
  }
  return undefined;
}

/** OneNote keeps pictures as they were pasted: more than Office's PNG and JPEG. */
function sniff(bytes: Uint8Array) {
  const ascii = (start: number, text: string) => [...text].every((char, index) => bytes[start + index] === char.charCodeAt(0));
  return sniffOfficeRasterMedia(bytes) ??
    (ascii(0, "GIF8") ? "image/gif" : ascii(0, "BM") ? "image/bmp" : ascii(0, "RIFF") && ascii(8, "WEBP") ? "image/webp" : undefined);
}

export async function GET(request: NextRequest) {
  try {
    const input = requestSchema.parse({
      artifactId: request.nextUrl.searchParams.get("artifactId"),
      sha: request.nextUrl.searchParams.get("sha") ?? undefined,
      object: request.nextUrl.searchParams.get("object") ?? undefined,
    });
    const found = await blob(input.artifactId as Id<"spectraArtifacts">, input);
    if (!found || (await sha256Payload(found.bytes)) !== found.sha) throw new Error("NATIVE_MEDIA_PART_UNAVAILABLE");
    const bytes = found.bytes;
    const mediaType = sniff(bytes);
    if (!mediaType) throw new Error("NATIVE_MEDIA_CONTENT_MISMATCH");
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": mediaType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": "inline",
        // Content-addressed: the same hash is the same picture forever. By
        // object, it is whatever OneNote holds now.
        "Cache-Control": input.sha ? "private, max-age=31536000, immutable" : "private, no-cache",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "NATIVE_MEDIA_UNAVAILABLE" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
}
