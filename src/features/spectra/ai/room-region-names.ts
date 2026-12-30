import * as Y from "yjs";
import { nativeArtifactProjection, nativeChangedRegionIds, NATIVE_PROJECTION_REGION } from "../../../../scripts/collaboration-native-projection.mjs";
import type { ArtifactTypeKey } from "../artifacts/types";
import type { ArtifactLiveValue } from "../collaboration/artifact-yjs-model";
import { planNativeArtifactYjsMutation } from "../work/models/yjs/native-artifact-model";

/**
 * What the live room will call the parts this change touches. The plan names one text of a card or a question
 * ("card-1:front"); the room names the whole of it ("card-1"), and refuses an AI's change to a part it doesn't hold.
 */
export function roomRegionNames(document: Y.Doc, typeKey: ArtifactTypeKey, desired: ArtifactLiveValue, schemaVersion: number): string[] {
  const before = nativeArtifactProjection(document, schemaVersion);
  if (!before) return [];
  const after = new Y.Doc();
  try {
    Y.applyUpdate(after, Y.encodeStateAsUpdate(document));
    after.transact(planNativeArtifactYjsMutation(after, typeKey, desired, { clientId: "room-region-names", kind: "ai", name: "Spectra AI" }).apply);
    return nativeChangedRegionIds(before, nativeArtifactProjection(after, schemaVersion)).filter((name) => name !== NATIVE_PROJECTION_REGION);
  } finally {
    after.destroy();
  }
}
