export declare const AGENT_HUB_AUDIENCE: "spectra-agent-hub";
export declare function signAgentHubTicket(claims: { sub: string; exp: number; /** "browser": opens only what a browser may, through the hub's browser door. */ use?: "browser"; view?: true; /** The computer a Bridge is, in its own ticket. */ device?: string }, key: string): Promise<string>;
/** A ticket for `accountId` that lasts `lifetimeMs`. */
export declare function agentHubTicket(accountId: string, key: string, lifetimeMs: number): Promise<string>;
