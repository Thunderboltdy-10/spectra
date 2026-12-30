/*
 * A file from somebody else (an attachment, a hand-in), shown as a page.
 *
 * A page made in the browser belongs to Spectra's own address: anything in it
 * that can run would run as the person reading it. The sender chooses the
 * file's type, so only kinds that can never carry a script open as a page.
 * Web pages, SVG pictures, XML and every unknown kind are saved instead.
 */
const SHOWN = new Set([
  "application/pdf",
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
]);

/** The one type a file may be shown as, or null when it must be saved instead. */
export function shownType(type: string): string | null {
  const plain = type.split(";", 1)[0]!.trim().toLowerCase();
  if (SHOWN.has(plain) || /^(audio|video)\/[a-z0-9.+-]+$/.test(plain)) return plain;
  return null;
}

/** Opens the file in a new tab; false when it can't be shown safely, so the caller saves it. */
export function openOutsideFile(blob: Blob, saidType: string): boolean {
  const type = shownType(blob.type || saidType);
  if (!type) return false;
  const url = URL.createObjectURL(new Blob([blob], { type }));
  window.open(url, "_blank", "noopener,noreferrer");
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return true;
}
