import type { Id } from "../../../../../../convex/_generated/dataModel";
import { resolveArtifactAssetBytes } from "@/features/spectra/lenses/asset-resolver-server";
import { fetchVerifiedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { readFamilyPackage, type FamilyPackage } from "@/features/spectra/lenses/onenote/package";
import { openFamily } from "@/features/spectra/lenses/onenote/board";
import type { WhiteboardNode } from "@/features/spectra/whiteboard/model";
import { boardWebPicture } from "@/features/spectra/whiteboard/figures";
import type { PictureBytes } from "./board-render";

const FIGURE_SIDE = 1_400;
const WEB_PICTURE_MS = 8_000;

/**
 * The bytes of the pictures on a board, as the board itself shows them: an
 * uploaded picture from its asset, a figure from its drawing, a OneNote printout from the notebook's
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
    if (typeof content.figure === "string") {
      const { drawSvg } = await import("@/features/spectra/widgets/draw-svg-server");
      return drawSvg(Buffer.from(content.figure), { side: FIGURE_SIDE }).catch(() => undefined);
    }
    // Boards from before pictures were copied in: one still shown from the web.
    if (boardWebPicture(content.url)) {
      const { fetchPublicPicture } = await import("@/features/spectra/sources/research/full-source");
      return fetchPublicPicture(content.url.trim(), AbortSignal.timeout(WEB_PICTURE_MS)).catch(() => undefined);
    }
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
