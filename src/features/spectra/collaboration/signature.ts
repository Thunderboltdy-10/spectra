/*
 * The colour someone goes by (docs/design/LIFE.md, "Spectra's cursor"): one per
 * account, for them and for their AI, in everything drawn for either. It is
 * chosen in Settings, or given by the account. Two people in one room never
 * wear the same one while there are colours left: whoever chose theirs keeps
 * it, and the other wears the next free one until one of them leaves. Everyone
 * in the room works it out alike, from who is there.
 */

export const SIGNATURES = ["violet", "blue", "teal", "green", "olive", "amber", "coral", "pink"] as const;
export type Signature = (typeof SIGNATURES)[number];

/** Its light and dark values are in styles/spectra-app.css, each read with `--sig-on` over it. */
export const signatureInk = (signature: Signature) => `var(--sig-${signature})`;
export const isSignature = (value: unknown): value is Signature => (SIGNATURES as readonly unknown[]).includes(value);

function hash(value: string) {
  let sum = 0;
  for (let index = 0; index < value.length; index += 1) sum = ((sum << 5) - sum + value.charCodeAt(index)) | 0;
  return Math.abs(sum);
}
/** The one an account has without choosing. */
export const givenSignature = (accountId: string): Signature => SIGNATURES[hash(accountId) % SIGNATURES.length]!;

type Person = { accountId: string; chosen?: Signature };
type Rooms = ReadonlyMap<string, readonly Person[]>;

/** Who wears what, with these people together. Same people, same answer, on every screen. */
export function wearing(people: readonly Person[]): Map<string, Signature> {
  const chosen = new Map<string, Signature | undefined>();
  for (const { accountId, chosen: own } of people) chosen.set(accountId, chosen.get(accountId) ?? own);
  const order = [...chosen].sort(([a, own], [b, other]) => Number(Boolean(other)) - Number(Boolean(own)) || (a < b ? -1 : 1));
  const worn = new Map<string, Signature>();
  const taken = new Set<Signature>();
  const waiting: Array<[string, Signature]> = [];
  for (const [accountId, own] of order) {
    const wants = own ?? givenSignature(accountId);
    if (taken.has(wants)) waiting.push([accountId, wants]);
    else {
      taken.add(wants);
      worn.set(accountId, wants);
    }
  }
  // Only then the others, so nobody loses theirs to someone who lost their own.
  for (const [accountId, wants] of waiting) {
    const from = SIGNATURES.indexOf(wants);
    const free = SIGNATURES.map((_, step) => SIGNATURES[(from + step) % SIGNATURES.length]!).find((each) => !taken.has(each)) ?? wants;
    taken.add(free);
    worn.set(accountId, free);
  }
  return worn;
}

let rooms: Rooms = new Map();
let own: Person | null = null;
let worn = new Map<string, Signature>();

function settle() {
  worn = wearing([...(own ? [own] : []), ...[...rooms.values()].flat()]);
  if (typeof document === "undefined") return;
  if (own) document.documentElement.style.setProperty("--ai-ink", signatureInk(signatureOf(own.accountId)));
  else document.documentElement.style.removeProperty("--ai-ink");
}

/** What an account wears now. */
export const signatureOf = (accountId: string): Signature => worn.get(accountId) ?? givenSignature(accountId);

/** Whose page this is, and the colour they chose, if they did. */
export function setOwnSignature(accountId: string | null, chosen?: Signature) {
  if ((own?.accountId ?? null) === accountId && own?.chosen === chosen) return;
  own = accountId ? { accountId, chosen } : null;
  settle();
}

export const ownAccountId = () => own?.accountId;

/** The colour to tell the others in a room, when it is one's own choice. */
export const ownChoice = () => own?.chosen;

/** Everyone in a room now; an empty list once it is left. */
export function roomHolds(room: string, people: readonly Person[]) {
  const before = rooms.get(room) ?? [];
  const same = before.length === people.length && people.every((person, index) => person.accountId === before[index]!.accountId && person.chosen === before[index]!.chosen);
  if (same) return;
  const next = new Map(rooms);
  if (people.length) next.set(room, people);
  else next.delete(room);
  rooms = next;
  settle();
}

/** Tests only. */
export function __resetSignatures() {
  rooms = new Map();
  own = null;
  settle();
}
