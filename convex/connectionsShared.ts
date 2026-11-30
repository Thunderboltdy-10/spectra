import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";

/*
 * What every connection shares (docs/workspace/03-connections.md): the
 * providers, the abilities an account can bring, the palette a connection
 * takes its colour from and the nickname it starts with. Pages, the AI and
 * the Connect sheet read connections through these, never per provider.
 */

export const connectorProvider = v.union(v.literal("notion"), v.literal("google"), v.literal("microsoft"));
export type ConnectorProvider = Doc<"cloudConnections">["provider"];

export const ABILITIES = ["files", "calendar", "mail", "tasks"] as const;
export type Ability = (typeof ABILITIES)[number];
export const ability = v.union(v.literal("files"), v.literal("calendar"), v.literal("mail"), v.literal("tasks"));
export type AbilityState = "off" | "on" | "needs_permission" | "not_yet";

/**
 * What each provider offers, and what isn't built yet ("Not available yet"
 * until its phase). Google's mail is sending only (03, "Google", Stage A):
 * its permission is gmail.send, and Mail shows the account as "Sending only".
 */
export const PROVIDER_ABILITIES: Record<ConnectorProvider, Partial<Record<Ability, "ready" | "not_yet">>> = {
  google: { files: "ready", calendar: "ready", tasks: "ready", mail: "ready" },
  microsoft: { files: "ready", calendar: "ready", mail: "ready", tasks: "ready" },
  notion: { files: "ready" },
};

/** The six colours a connection can take: the prism's own hues (docs/design/LANGUAGE.md), in the order new ones are given out. */
export const CONNECTION_PALETTE = ["blue", "green", "violet", "orange", "red", "yellow"] as const;
export type ConnectionColour = (typeof CONNECTION_PALETTE)[number];

export function isConnectionColour(value: unknown): value is ConnectionColour {
  return typeof value === "string" && (CONNECTION_PALETTE as readonly string[]).includes(value);
}

/** The next colour nobody uses yet; once all six are taken, the least used. */
export function nextColour(taken: readonly (string | undefined)[]): ConnectionColour {
  const counts = new Map<string, number>(CONNECTION_PALETTE.map((colour) => [colour, 0]));
  for (const colour of taken) if (colour && counts.has(colour)) counts.set(colour, counts.get(colour)! + 1);
  let best: ConnectionColour = CONNECTION_PALETTE[0];
  for (const colour of CONNECTION_PALETTE) if (counts.get(colour)! < counts.get(best)!) best = colour;
  return best;
}

export const PROVIDER_NAME: Record<ConnectorProvider, string> = { google: "Google", microsoft: "Microsoft", notion: "Notion" };

/** "Google · school": the provider and the first part of the account's domain. A Notion workspace keeps its own name. */
export function defaultNickname(provider: ConnectorProvider, email: string | undefined, label: string) {
  if (provider === "notion") return label.trim().slice(0, 60) || "Notion";
  const domain = email?.split("@")[1]?.toLowerCase();
  if (!domain) return PROVIDER_NAME[provider];
  const personal = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com"];
  const word = personal.includes(domain) ? "personal" : domain.split(".")[0]!.slice(0, 24);
  return `${PROVIDER_NAME[provider]} · ${word}`;
}

/** Each ability's state on one connection; rows from before abilities had files only. */
export function abilityStates(row: Pick<Doc<"cloudConnections">, "provider" | "abilities">): Record<Ability, AbilityState> {
  const offered = PROVIDER_ABILITIES[row.provider];
  const stored = row.abilities ?? { files: "on" as const };
  const states = {} as Record<Ability, AbilityState>;
  for (const name of ABILITIES) {
    const offer = offered[name];
    states[name] = !offer ? "off" : offer === "not_yet" ? "not_yet" : (stored[name] ?? "off");
  }
  return states;
}

/** Which abilities a provider offers at all (a Notion workspace has files only). */
export function offeredAbilities(provider: ConnectorProvider): Ability[] {
  return ABILITIES.filter((name) => PROVIDER_ABILITIES[provider][name]);
}
