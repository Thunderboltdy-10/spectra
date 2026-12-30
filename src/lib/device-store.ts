import { agentHubTicket } from "../../shared/agent-hub-ticket.mjs";
import WebSocket from "ws";
import { localBridgeRelay } from "./local-bridge-relay";
import { BRIDGE_WS_ORIGIN } from "../../shared/bridge-port";

/*
 * The server's way to the work kept on someone's computer: straight to Bridge
 * when they run on the same machine, through the hub when the server is hosted.
 */

const LOCAL_BRIDGE = BRIDGE_WS_ORIGIN;
const TICKET_MS = 60_000;
const CALL_TIMEOUT_MS = 20_000;

const hubUrl = () => process.env.SPECTRA_AGENT_HUB_URL?.trim().replace(/\/$/, "") || null;

function hubTicket(accountId: string) {
  const secret = process.env.SPECTRA_COLLAB_TOKEN_SECRET?.trim();
  if (!secret) throw new Error("DEVICE_STORE_UNAVAILABLE: Bridge can't be reached from this server.");
  return agentHubTicket(accountId, secret, TICKET_MS);
}

/** The hub's address for one provider, on the computer holding `store` when it is named. */
const hubAddress = (hub: string, provider: "rooms" | "store" | "store-at", store?: string | null, computer?: string | null) =>
  `${hub}/_spectra/agent-hub/server?provider=${provider}${store ? `&store=${encodeURIComponent(store)}` : ""}${computer ? `&computer=${encodeURIComponent(computer)}` : ""}`;

/**
 * How a server connection reaches a room on the person's computer: the one
 * holding `store` when it is named (someone with a laptop and a desktop),
 * otherwise the one that connected last.
 */
export async function deviceRoomEndpoint(accountId: string, store?: string | null) {
  const hub = hubUrl();
  if (!hub) {
    const relay = await localBridgeRelay(accountId);
    return { url: `${LOCAL_BRIDGE}/v1/rooms?${relay.query}`, token: relay.token, protocols: undefined };
  }
  return {
    url: hubAddress(hub, "rooms", store),
    token: "hub",
    protocols: ["spectra-agent", await hubTicket(accountId)],
  };
}

export async function deviceStoreCall<T = unknown>(
  accountId: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = CALL_TIMEOUT_MS,
  store?: string | null,
  /** The computer it is about, for someone with more than one on. */
  computer?: string | null,
  /** That one or none: what is sent is for no other computer. A hub from before this knows no such line and refuses it. */
  only = false,
): Promise<T> {
  if (only && !computer) throw new Error("DEVICE_STORE_UNAVAILABLE: No computer was named.");
  const hub = hubUrl();
  const started = Date.now();
  const relay = hub ? null : await localBridgeRelay(accountId, Math.min(timeoutMs, 2_500));
  if (only && relay && relay.deviceId !== computer) throw new Error("DEVICE_STORE_UNAVAILABLE: That is another computer.");
  const ticket = hub ? await hubTicket(accountId) : null;
  const socket = hub
    ? new WebSocket(hubAddress(hub, only ? "store-at" : "store", store, computer), ["spectra-agent", ticket!])
    : new WebSocket(`${LOCAL_BRIDGE}/v1/store?${relay!.query}`, ["spectra-agent", relay!.token]);
  return new Promise<T>((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.on("error", () => undefined);
      socket.close();
      settle();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error("DEVICE_STORE_UNAVAILABLE: Bridge didn't answer.")));
    }, Math.max(1, timeoutMs - (Date.now() - started)));
    socket.on("open", () => socket.send(JSON.stringify({ id: 1, method, params })));
    socket.on("message", (data) => {
      try {
        const reply = JSON.parse(String(data)) as { result?: T; error?: string };
        finish(() => (reply.error ? reject(new Error(reply.error)) : resolve(reply.result as T)));
      } catch (error) {
        finish(() => reject(error instanceof Error ? error : new Error(String(error))));
      }
    });
    socket.on("error", () =>
      finish(() => reject(new Error("DEVICE_STORE_UNAVAILABLE: Bridge isn't reachable."))),
    );
    socket.on("close", (code) =>
      finish(() => reject(new Error(`DEVICE_STORE_UNAVAILABLE: Bridge closed the connection (${code}).`))),
    );
  });
}

/** This computer's store, if Bridge answers quickly. Work never waits on it for long. */
export async function reachableDeviceStore(accountId: string) {
  try {
    const ask = (ms: number) => deviceStoreCall<{ storeId?: string }>(accountId, "summary", {}, ms);
    // A computer that is away says so at once. One that is only busy is asked again: "it isn't open" would be wrong.
    const summary = await ask(2_500).catch((error: unknown) => {
      if (error instanceof Error && error.message.endsWith("didn't answer.")) return ask(6_000);
      throw error;
    });
    return summary.storeId ?? null;
  } catch {
    return null;
  }
}
