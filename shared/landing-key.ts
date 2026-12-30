/*
 * The key the public site's server shows Convex when it keeps a visitor's
 * request. Made from the server key for this one use, so the server key itself
 * never travels as an argument, and one that got out opens nothing else.
 */
export async function landingKey(serverKey: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(serverKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode("spectra.landing-requests.v1")));
  return [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
