/*
 * Addresses as people type and paste them, and who a reply goes to. Pure.
 */

export type Recipient = { address: string; name?: string };

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;

export const isAddress = (text: string) => ADDRESS.test(text.trim());

/** "Ana <ana@school.org>, bo@x.com; Cy" → recipients, plus what wasn't an address. */
export function readRecipients(text: string): { found: Recipient[]; rest: string[] } {
  const found: Recipient[] = [];
  const rest: string[] = [];
  for (const piece of text.split(/[,;\n]+/)) {
    const part = piece.trim();
    if (!part) continue;
    const angle = /^"?([^"<]*?)"?\s*<([^>]+)>$/.exec(part);
    const address = (angle ? angle[2] : part).trim().replace(/^mailto:/i, "");
    if (!isAddress(address)) {
      rest.push(part);
      continue;
    }
    const name = angle?.[1]?.trim();
    found.push({ address, ...(name ? { name } : {}) });
  }
  return { found, rest };
}

/** The same address twice is one recipient, whatever its capitals. */
export function addRecipients(list: readonly Recipient[], more: readonly Recipient[]) {
  const seen = new Set(list.map((entry) => entry.address.toLowerCase()));
  const out = [...list];
  for (const entry of more) {
    const key = entry.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

export const recipientLabel = (entry: Recipient) => entry.name || entry.address;

/** Who a reply goes to: the sender, and for Reply all everyone else on it but the person. */
export function replyRecipients(
  message: { from: Recipient | null; to: readonly Recipient[]; cc: readonly Recipient[] },
  own: string,
  mode: "reply" | "replyAll" | "forward",
): { to: Recipient[]; cc: Recipient[] } {
  if (mode === "forward") return { to: [], cc: [] };
  const me = own.toLowerCase();
  const notMe = (entry: Recipient) => entry.address.toLowerCase() !== me;
  const sender = message.from && notMe(message.from) ? [message.from] : [];
  if (mode === "reply") return { to: sender.length ? sender : message.to.filter(notMe).slice(0, 1), cc: [] };
  const to = addRecipients(sender, message.to.filter(notMe));
  const cc = addRecipients([], message.cc.filter(notMe)).filter((entry) => !to.some((other) => other.address.toLowerCase() === entry.address.toLowerCase()));
  return { to, cc };
}

const PUBLIC_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com",
]);

/** A school's own domain, from the address of a school account; none for a personal one. */
export function schoolDomain(address: string) {
  const domain = address.split("@")[1]?.toLowerCase();
  return domain && !PUBLIC_DOMAINS.has(domain) ? domain : null;
}

/** "ana@school.org" sent from a school's domain, or any of its subdomains. */
export function fromDomain(address: string | undefined, domains: ReadonlySet<string>) {
  const domain = address?.split("@")[1]?.toLowerCase();
  if (!domain) return false;
  for (const school of domains) if (domain === school || domain.endsWith(`.${school}`)) return true;
  return false;
}
