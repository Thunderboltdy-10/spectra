/*
 * This browser's own key. It is made here, can't be read out by any page, and
 * only signs. A computer that was told "this device is mine" in its own window
 * remembers the key's other half, so being signed in to Spectra is never enough
 * for a terminal there (bridge-core/src/code/afar.rs).
 */

const NAME = "spectra-device-key";
const STORE = "keys";

const url64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function open() {
  const request = indexedDB.open(NAME, 1);
  request.onupgradeneeded = () => void request.result.createObjectStore(STORE);
  return done(request);
}

let pair: Promise<CryptoKeyPair> | null = null;

async function keep(): Promise<CryptoKeyPair> {
  // One tab makes it; the others find it.
  return navigator.locks.request(NAME, async () => {
    const kept = await open();
    try {
      const there = await done(kept.transaction(STORE).objectStore(STORE).get("own") as IDBRequest<CryptoKeyPair | undefined>);
      if (there) return there;
      const made = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
      await done(kept.transaction(STORE, "readwrite").objectStore(STORE).put(made, "own"));
      return made;
    } finally {
      kept.close();
    }
  });
}

/** Shows a computer that this browser holds its key. Null where a browser keeps nothing, as in a private window of some. */
export async function proveDevice(computer: string, nonce: string): Promise<{ key: string; sign: string } | null> {
  try {
    const { privateKey, publicKey } = await (pair ??= keep());
    const words = new TextEncoder().encode(`spectra-code-device|${computer}|${nonce}`);
    const [key, sign] = await Promise.all([crypto.subtle.exportKey("raw", publicKey), crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, words)]);
    return { key: url64(key), sign: url64(sign) };
  } catch {
    pair = null;
    return null;
  }
}

/** What to call this device in the computer's window. */
export function deviceName(agent = typeof navigator === "undefined" ? "" : navigator.userAgent) {
  const kind = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) ? "iPad" : /Android/.test(agent) ? (/Mobile/.test(agent) ? "Android phone" : "Android tablet") : /Windows/.test(agent) ? "Windows computer" : /CrOS/.test(agent) ? "Chromebook" : /Mac/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux computer" : "Device";
  const browser = /Edg/.test(agent) ? "Edge" : /Firefox|FxiOS/.test(agent) ? "Firefox" : /Chrome|CriOS/.test(agent) ? "Chrome" : /Safari/.test(agent) ? "Safari" : "";
  return browser ? `${kind} with ${browser}` : kind;
}
