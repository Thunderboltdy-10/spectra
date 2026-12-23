import * as Y from "yjs";
import {
  initializeNativeArtifactDocument,
  nativeArtifactProjection,
} from "../../../../scripts/collaboration-native-projection.mjs";
import { bytesToBase64, wordsOf, type DeviceProjection, type DeviceSeed } from "./device-bytes";

/*
 * Work kept on a computer has no gateway to write its first version or to say
 * what it holds now, so whoever opens it does: the same native model a cloud
 * room would build, handed to Bridge, and the same projection read back out.
 */

export function deviceProjectionOf(document: Y.Doc, schemaVersion: number): DeviceProjection | null {
  const projection = nativeArtifactProjection(document, schemaVersion);
  if (!projection) return null;
  return {
    title: projection.title,
    ...(projection.summary ? { summary: projection.summary } : {}),
    tags: projection.tags,
    blueprintKey: projection.typeKey,
    schemaVersion: projection.schemaVersion,
    content: projection.content,
    text: wordsOf(projection.content),
  };
}

/** A new work's first version, and what it says about itself. */
export function deviceBaseline(seed: DeviceSeed) {
  const document = new Y.Doc();
  try {
    initializeNativeArtifactDocument(document, seed);
    return {
      stateBase64: bytesToBase64(Y.encodeStateAsUpdate(document)),
      projection: deviceProjectionOf(document, seed.schemaVersion),
    };
  } finally {
    document.destroy();
  }
}
