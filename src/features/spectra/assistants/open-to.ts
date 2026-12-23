import "server-only";
import { isPlatformOperatorEmail } from "@/lib/auth-server";

/*
 * Whether Spectra answers ChatGPT and Claude here, and for whom. In
 * development SPECTRA_MCP_ENABLED=1 opens it to everyone. In production it
 * also needs its one public address, and only the operators and the people in
 * SPECTRA_MCP_PEOPLE can connect ("*" is everyone).
 */

const production = () => process.env.NODE_ENV === "production";

/** The public address of the MCP, or null when nobody was told one. */
export const assistantsAddress = () => process.env.SPECTRA_MCP_ADDRESS?.trim() || null;

/** Where requests may come through: the one public door in production, any of the gateway's own in development. */
function publicOrigin() {
  const address = assistantsAddress() ?? "";
  return /^https:\/\/[\w.-]+\/mcp$/.test(address) ? new URL(address).origin : null;
}

export const assistantsOn = () => process.env.SPECTRA_MCP_ENABLED === "1" && (!production() || publicOrigin() !== null);

export const cameThrough = (origin: string) => /^https?:\/\/[\w.:-]+$/.test(origin) && (!production() || origin === publicOrigin());

export function assistantsOpenTo(email: string) {
  if (!assistantsOn()) return false;
  if (!production()) return true;
  const people = (process.env.SPECTRA_MCP_PEOPLE ?? "").split(",").map((person) => person.trim().toLowerCase()).filter(Boolean);
  return people.includes("*") || people.includes(email.trim().toLowerCase()) || isPlatformOperatorEmail(email);
}
