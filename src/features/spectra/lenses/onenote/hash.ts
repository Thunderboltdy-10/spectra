/**
 * Stable 64-bit keys for OneNote ids. A board stores `nativeKey(objectID)`,
 * never the id itself: OneNote ids are facts of one computer and stay there.
 * Two independent 32-bit FNV-1a lanes with a murmur finish; synchronous so
 * the lens and the studio share it.
 */
function lane(value: string, seed: number) {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function nativeKey(value: string) {
  const exported = /^onekey:([a-f0-9]{16})$/.exec(value);
  if (exported) return exported[1]!;
  return lane(value, 0x811c9dc5) + lane(value, 0x9747b28c);
}

export const ONENOTE_SOURCE = "onenote";
export const pageIdFor = (pageId: string) => `pg_${nativeKey(pageId)}`;
export const nodeIdFor = (objectId: string) => `on_${nativeKey(objectId)}`;
