import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Id } from "../../../../../../../convex/_generated/dataModel";
import { fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { sniffOfficeRasterMedia } from "@/features/spectra/lenses/office-media";
import { readFamilyPackage, type FamilyPackage } from "@/features/spectra/lenses/onenote/package";
import { sha256Payload } from "@/features/spectra/lenses/docx-lens";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({
  artifactId: z.string().min(1),
  sha: z.string().regex(/^[a-f0-9]{64}$/),
});

/** The last families read, by payload hash: a page of pictures asks for each. */
const recent = new Map<string, FamilyPackage>();
function remember(hash: string, pkg: FamilyPackage) {
  recent.delete(hash);
  recent.set(hash, pkg);
  while (recent.size > 4) recent.delete(recent.keys().next().value!);
}

async function blob(workId: Id<"spectraArtifacts">, sha: string) {
  // Authorization is the payload query's: it answers only for someone who may read the work.
  for (const prefer of ["local-latest", "cloud"] as const) {
    const truth = await fetchVerifiedNativePayload(workId, prefer).catch(() => undefined);
    if (!truth) continue;
    const pkg = recent.get(truth.truth.hash) ?? readFamilyPackage(truth.payload);
    remember(truth.truth.hash, pkg);
    const bytes = pkg.blobs.get(sha);
    if (bytes) return bytes;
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
      sha: request.nextUrl.searchParams.get("sha"),
    });
    const bytes = await blob(input.artifactId as Id<"spectraArtifacts">, input.sha);
    if (!bytes || (await sha256Payload(bytes)) !== input.sha) throw new Error("NATIVE_MEDIA_PART_UNAVAILABLE");
    const mediaType = sniff(bytes);
    if (!mediaType) throw new Error("NATIVE_MEDIA_CONTENT_MISMATCH");
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": mediaType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": "inline",
        // Content-addressed: the same hash is the same picture forever.
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "NATIVE_MEDIA_UNAVAILABLE" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
}
