import { describe, expect, it } from "vitest";
import { blobKeyIsValid, blobReadExpiry, readBlobReceipt, signBlobReceipt, BLOB_READ_TTL_MS } from "./blob-signing";

describe("blob signing", () => {
  it("accepts only keys Spectra makes", () => {
    expect(blobKeyIsValid("p/j57abc/0f8e7d6c-5b4a-4321-9876-abcdefabcdef")).toBe(true);
    for (const key of ["", "p/../x", "/p/a/bbbbbbbb", "p/a/b/c/dddddddd", "p/a/short"]) expect(blobKeyIsValid(key)).toBe(false);
  });

  it("gives read addresses that outlive a cached query", () => {
    const now = Date.UTC(2026, 10, 29, 12, 3);
    const expires = blobReadExpiry(now);
    expect(expires - now).toBeGreaterThanOrEqual(BLOB_READ_TTL_MS);
    // Calls within the same ten minutes agree, so a cached answer is the same answer.
    expect(blobReadExpiry(now + 60_000)).toBe(expires);
  });

  it("trusts a receipt only with its own signature", async () => {
    const receipt = { key: "p/a1/0f8e7d6c-5b4a-4321", bytes: 3, sha256: "a".repeat(64), mediaType: "text/plain" };
    const token = await signBlobReceipt("secret", receipt);
    expect(await readBlobReceipt("secret", token)).toEqual(receipt);
    expect(await readBlobReceipt("other", token)).toBeNull();
    const [body, signature] = token.split(".");
    const tampered = btoa(JSON.stringify({ ...receipt, bytes: 4 })).replace(/=+$/, "");
    expect(await readBlobReceipt("secret", `${tampered}.${signature}`)).toBeNull();
    expect(await readBlobReceipt("secret", `${body}.${signature}.x`)).toBeNull();
  });
});
