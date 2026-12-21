import type { ReactNode } from "react";

/*
 * The view has no Convex connection: that would mean handing an outside page
 * the person's whole sign-in. The document itself is live through its room;
 * what else the editor would read from Convex (history, comments, sharing)
 * stays unanswered, and what it would change says where to do it.
 */

const elsewhere = () => Promise.reject(new Error("Open this in Spectra to do that."));
const nothing = () => elsewhere;
const client = {
  query: elsewhere,
  mutation: elsewhere,
  action: elsewhere,
  watchQuery: () => ({ onUpdate: () => () => undefined, localQueryResult: () => undefined, journal: () => undefined }),
  prewarmQuery: () => undefined,
  connectionState: () => ({ isWebSocketConnected: false, hasInflightRequests: false }),
  subscribeToConnectionState: () => () => undefined,
  close: () => Promise.resolve(),
};
const mutation = Object.assign(elsewhere, { withOptimisticUpdate: () => elsewhere });

export const useConvexAuth = () => ({ isLoading: false, isAuthenticated: false });
export const useQuery = () => undefined;
export const useQueries = () => ({});
export const usePaginatedQuery = () => ({ results: [], status: "LoadingFirstPage" as const, isLoading: true, loadMore: () => undefined });
export const useMutation = () => mutation;
export const useAction = nothing;
export const useConvex = () => client;
export const useConvexConnectionState = () => client.connectionState();
export class ConvexReactClient {
  constructor() {
    return client as unknown as ConvexReactClient;
  }
}
const Through = ({ children }: { children?: ReactNode }) => <>{children}</>;
export { Through as ConvexProvider, Through as ConvexProviderWithAuth, Through as ConvexProviderWithClerk };
