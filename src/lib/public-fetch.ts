import "server-only";

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { isNonPublicAddress } from "@/lib/network-egress";

/*
 * Asks an https address somebody else chose: a web page, a school's own host.
 * The host's address is judged at the moment of connecting and the connection
 * is made to that same address, so a name that answers differently the second
 * time (DNS rebinding) reaches nothing private. Every redirect is judged the
 * same way, or not followed at all.
 */

export class PrivateAddressError extends Error {
  constructor() {
    super("EGRESS_BLOCKED: That address isn't reachable from the internet.");
    this.name = "PrivateAddressError";
  }
}

type Resolve = (hostname: string, done: (error: Error | null, found: LookupAddress[]) => void) => void;
const resolveName: Resolve = (hostname, done) => dnsLookup(hostname, { all: true, verbatim: true }, done);

/** A lookup that hands over a name's addresses only when every one of them is public. Exported for tests. */
export function publicLookup(resolve: Resolve = resolveName): LookupFunction {
  return (hostname, options, callback) =>
    resolve(hostname, (error, found) => {
      if (error || !found.length || found.some(({ address }) => isNonPublicAddress(address))) return callback(error ?? new PrivateAddressError(), "", 0);
      if (options.all) callback(null, found);
      else callback(null, found[0]!.address, found[0]!.family);
    });
}

function httpsAddress(value: string | URL) {
  const url = new URL(value);
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  // A number in place of a name is connected to without a lookup, so it is judged here.
  if (url.protocol !== "https:" || url.username || url.password || (isIP(host) && isNonPublicAddress(host))) throw new PrivateAddressError();
  return url;
}

export type PublicFetchInit = {
  headers?: Readonly<Record<string, string>>;
  signal: AbortSignal;
  /** How many redirects to follow; without any, a redirect comes back as the answer. The next address is told what is accepted and who asks, never a key. */
  redirects?: number;
  resolve?: Resolve;
};

/** Answers with the response and the address it came from. The body is read as it is asked for: cancel it, or read it to its end. */
export async function publicFetch(address: string | URL, { headers = {}, signal, redirects = 0, resolve }: PublicFetchInit): Promise<{ response: Response; url: URL }> {
  let url = httpsAddress(address);
  const sent = new Headers(headers);
  if (!sent.has("user-agent")) sent.set("user-agent", "node");
  sent.set("accept-encoding", "identity");
  for (let turn = 0; ; turn += 1) {
    const answer = await new Promise<IncomingMessage>((done, failed) =>
      request(url, { method: "GET", agent: false, lookup: publicLookup(resolve), signal, headers: Object.fromEntries(sent) }, done).once("error", failed).end());
    const status = answer.statusCode ?? 502;
    const next = status >= 300 && status < 400 && status !== 304 ? answer.headers.location : undefined;
    if (next && turn < redirects) {
      answer.destroy();
      url = httpsAddress(new URL(next, url));
      for (const name of [...sent.keys()]) if (!["accept", "accept-encoding", "user-agent"].includes(name)) sent.delete(name);
      continue;
    }
    const kept = new Headers();
    for (const [name, value] of Object.entries(answer.headers)) if (value !== undefined) kept.set(name, Array.isArray(value) ? value.join(", ") : value);
    const empty = status === 204 || status === 205 || status === 304;
    if (empty) answer.resume();
    return { response: new Response(empty ? null : (Readable.toWeb(answer) as ReadableStream<Uint8Array>), { status, headers: kept }), url };
  }
}
