import { Document } from "@ariadng/office/docx";
import { NextRequest, NextResponse } from "next/server";
import * as z from "zod";
import type { Id } from "../../../../../../../convex/_generated/dataModel";
import {
  fetchVerifiedNativePayload,
  fetchVerifiedNativePayloadByHash,
} from "@/features/spectra/lenses/native-payload-server";
import { OFFICE_ARCHIVE_LIMITS, prepareBoundedArchiveBytes } from "../../../../../../../shared/parser-limits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const IMAGE_RELATIONSHIP =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

const requestSchema = z.object({
  artifactId: z.string().min(1),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  partName: z.string().regex(/^\/word\/media\/[^/\\\u0000-\u001f]{1,400}$/u),
});

function hasMagic(mediaType: string, bytes: Uint8Array) {
  if (mediaType === "image/png")
    return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
      (byte, index) => bytes[index] === byte,
    );
  return (
    mediaType === "image/jpeg" &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

/** The last packages opened, by hash: a document asks for each of its pictures at once. */
const opened = new Map<string, Promise<Document>>();
function openOnce(hash: string, payload: Uint8Array) {
  const known = opened.get(hash);
  if (known) return known;
  const document = prepareBoundedArchiveBytes(payload, OFFICE_ARCHIVE_LIMITS).then((bytes) => Document.open(bytes));
  opened.set(hash, document);
  document.catch(() => opened.delete(hash));
  while (opened.size > 3) opened.delete(opened.keys().next().value!);
  return document;
}

export async function GET(request: NextRequest) {
  try {
    const input = requestSchema.parse({
      artifactId: request.nextUrl.searchParams.get("artifactId"),
      payloadHash: request.nextUrl.searchParams.get("payloadHash"),
      partName: request.nextUrl.searchParams.get("partName"),
    });
    let payload: Awaited<ReturnType<typeof fetchVerifiedNativePayload>> | Awaited<ReturnType<typeof fetchVerifiedNativePayloadByHash>>;
    let servedFromCurrentRevision = false;
    try {
      payload = await fetchVerifiedNativePayloadByHash(
        input.payloadHash,
        input.artifactId as Id<"spectraArtifacts">,
      );
    } catch (error) {
      // Projections can outlive their native source package. If the package
      // payload has been released, use the current linked DOCX and resolve
      // the same media part there; never turn a stale media URL into a
      // permanently cached image from a different revision.
      if (
        !(error instanceof Error) ||
        error.message !== "NATIVE_PAYLOAD_UNAVAILABLE"
      )
        throw error;
      payload = await fetchVerifiedNativePayload(
        input.artifactId as Id<"spectraArtifacts">,
        "cloud",
      );
      servedFromCurrentRevision = true;
    }

    const document = await openOnce(payload.truth.hash, payload.payload);
    const relationship = document.office.mainPart
      .relationships()
      .byType(IMAGE_RELATIONSHIP)
      .find((candidate) => {
        const part = document.office.package.relatedPart(
          document.office.mainPart,
          candidate.id,
        );
        return part?.name.toLowerCase() === input.partName.toLowerCase();
      });
    const part = relationship
      ? document.office.package.relatedPart(
          document.office.mainPart,
          relationship.id,
        )
      : undefined;
    const mediaType = part?.contentType.toLowerCase() ?? "";
    if (!part || !["image/png", "image/jpeg"].includes(mediaType))
      throw new Error("NATIVE_MEDIA_PART_UNAVAILABLE");
    const bytes = await part.read();
    if (!bytes.byteLength || !hasMagic(mediaType, bytes))
      throw new Error("NATIVE_MEDIA_CONTENT_MISMATCH");

    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": mediaType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": "inline",
        "Cache-Control": servedFromCurrentRevision
          ? "private, no-store"
          : "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    // Keep authorization, stale-revision and missing-part failures
    // indistinguishable to callers probing package internals.
    return NextResponse.json(
      { error: "NATIVE_MEDIA_UNAVAILABLE" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
