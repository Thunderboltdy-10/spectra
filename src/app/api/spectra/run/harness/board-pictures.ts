import type { Id } from "../../../../../../convex/_generated/dataModel";
import { resolveArtifactAssetBytes } from "@/features/spectra/lenses/asset-resolver-server";
import { fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { readFamilyPackage, type FamilyPackage } from "@/features/spectra/lenses/onenote/package";
import { openFamily } from "@/features/spectra/lenses/onenote/board";
import type { WhiteboardNode } from "@/features/spectra/whiteboard/model";
import type { PictureBytes } from "./board-render";

/**
 * The bytes of the pictures on a board, as the board itself shows them: an
 * uploaded picture from its asset, a OneNote printout from the notebook's
 * own package (read once per drawing, whichever copy is newest). Reads go
 * through the same authorised queries the board's picture routes use.
 */
export function boardPictureBytes(artifactId: string): PictureBytes {
  let family: Promise<FamilyPackage | undefined> | undefined;
  const onenote = () =>
    (family ??= (async () => {
      for (const prefer of ["local-latest", "cloud"] as const) {
        const truth = await fetchVerifiedNativePayload(artifactId as Id<"spectraArtifacts">, prefer).catch(() => undefined);
        if (truth) return readFamilyPackage(truth.payload);
      }
      return undefined;
    })().catch(() => undefined));
  let shaByObject: Map<string, string> | undefined;
  return async (node: WhiteboardNode) => {
    const content = node.content && typeof node.content === "object" ? (node.content as Record<string, unknown>) : {};
    if (typeof content.assetId === "string")
      return (await resolveArtifactAssetBytes(content.assetId as Id<"artifactAssets">).catch(() => undefined))?.bytes;
    const object = node.provenance?.source === "onenote" ? node.provenance.sourceId : undefined;
    let sha = typeof content.nativeBlob === "string" ? content.nativeBlob : undefined;
    if (!sha && !object) return undefined;
    const pkg = await onenote();
    if (!pkg) return undefined;
    if (!sha && object) {
      shaByObject ??= new Map(
        openFamily(pkg).content.nodes.flatMap((item) => {
          const blob = (item.content as { nativeBlob?: unknown } | null)?.nativeBlob;
          return item.type === "image" && item.provenance?.sourceId && typeof blob === "string" ? [[item.provenance.sourceId, blob] as [string, string]] : [];
        }),
      );
      sha = shaByObject.get(object);
    }
    return sha ? pkg.blobs.get(sha) : undefined;
  };
}
