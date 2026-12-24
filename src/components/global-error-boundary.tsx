"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { readConvexError } from "../../shared/convex-error.mjs";
import { humanizePublicFailure } from "@/features/spectra/bridge/humanize";
import { LivePrism } from "@/app/landing/spectra/prism/live-prism";
import { Button } from "@/components/ui/button";
import { SPECTRA_REQUEST_UNREACHABLE } from "@/features/spectra/data/request";

type Props = { children: ReactNode; resetKey?: string | null };
type State = { hasError: boolean; error?: Error };

/** Why a part of Spectra stopped: this device lost its connection, or something else broke. */
export type IsolatedFailure = { offline: boolean; retry: () => void };

type IsolatedProps = {
  children: ReactNode;
  /** What shows instead. A function can say different things for offline and for any other failure. */
  fallback?: ReactNode | ((failure: IsolatedFailure) => ReactNode);
  /** Milliseconds until a part that nobody can press "Try again" on is drawn again; each failure in a row waits twice as long. */
  returnsAfter?: number;
};
type IsolatedState = { failed: boolean; offline: boolean };

/** Offline only when it is: the browser says so, or a Spectra request never reached the server. */
function failedOffline(error: unknown) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return error instanceof Error && error.message === SPECTRA_REQUEST_UNREACHABLE;
}

/** Swallows a subtree failure so a bad query cannot blank the whole product. */
export class IsolatedErrorBoundary extends Component<IsolatedProps, IsolatedState> {
  private failures = 0;
  private returning: ReturnType<typeof setTimeout> | undefined;

  constructor(props: IsolatedProps) {
    super(props);
    this.state = { failed: false, offline: false };
  }

  static getDerivedStateFromError(error: unknown): IsolatedState {
    return { failed: true, offline: failedOffline(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (!this.state.offline) console.error("[IsolatedErrorBoundary]", error, info.componentStack);
    if (this.props.returnsAfter === undefined) return;
    clearTimeout(this.returning);
    this.returning = setTimeout(this.recover, this.props.returnsAfter * 2 ** Math.min(this.failures++, 7));
  }

  componentDidMount() {
    window.addEventListener("online", this.recover);
  }

  componentWillUnmount() {
    window.removeEventListener("online", this.recover);
    clearTimeout(this.returning);
  }

  recover = () => {
    if (this.state.failed) this.setState({ failed: false, offline: false });
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const failure: IsolatedFailure = { offline: this.state.offline, retry: this.recover };
    const { fallback } = this.props;
    if (typeof fallback === "function") return fallback(failure);
    if (fallback !== undefined) return fallback;
    return failure.offline ? (
      <p className="px-4 py-6 text-caption text-[var(--text-secondary)]" role="status">
        You’re offline. This part comes back when you are.
      </p>
    ) : (
      <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-6">
        <p className="text-caption text-[var(--text-secondary)]">This part of Spectra stopped working.</p>
        <Button size="sm" onClick={failure.retry}>
          Try again
        </Button>
        <Button size="sm" variant="ghost" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    );
  }
}

/**
 * Something drawn around the page (the rail, a note, a watcher). When it fails
 * it steps out and comes back by itself: the page and the work in it stay.
 */
export function AroundThePage({ children }: { children: ReactNode }) {
  return (
    <IsolatedErrorBoundary fallback={null} returnsAfter={2_000}>
      {children}
    </IsolatedErrorBoundary>
  );
}

/** Recovery shared by the client boundary and the app router's error.tsx, so a
 * server-rendered failure looks the same as a client one. Full screen, or the
 * page's own area when the rail around it still works. */
export function ErrorScreen({ error, onRetry, inPage = false }: { error?: unknown; onRetry: () => void; inPage?: boolean }) {
  // React lazy and the module runtime retain failed imports. Resetting a
  // boundary or refetching a route cannot replace that rejected module payload.
  const needsReload =
    (error instanceof Error && error.name === "ChunkLoadError") ||
    /^(?:Failed to load chunk\b|Loading (?:CSS )?chunk\b.*\bfailed\b|Failed to fetch dynamically imported module\b|Importing a module script failed\b|error loading dynamically imported module\b)/i.test(
      readConvexError(error).message || "",
    );
  return (
    <div className={`flex flex-col items-center justify-center gap-5 p-8 text-[var(--text-primary)] ${inPage ? "h-full min-h-0 flex-1 overflow-auto" : "min-h-dvh bg-[var(--bg-primary)]"}`}>
      <LivePrism width="104px" mode="problem" interactive label="Spectra. Drag to spin it." />
      <div className="max-w-md text-center">
        <h1 className="text-title font-semibold">Something went wrong</h1>
        <p className="mt-2 text-ui leading-6 text-[var(--text-secondary)]">
          {needsReload
            ? "Part of Spectra could not load. Reconnect, then reload the page."
            : humanizePublicFailure(error)}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {!needsReload && (
          <Button variant="primary" size="lg" onClick={onRetry}>
            Try again
          </Button>
        )}
        <Button variant={needsReload ? "primary" : "secondary"} size="lg" onClick={() => window.location.reload()}>
          Reload page
        </Button>
        {/* The app has no browser buttons of its own. A full load, so what broke here is gone there. */}
        {needsReload ? null : <Button
          variant="ghost"
          size="lg"
          onClick={() => {
            if (window.history.length > 1) {
              window.addEventListener("popstate", () => window.location.reload(), { once: true });
              window.history.back();
            } else window.location.assign(window.location.origin);
          }}
        >
          Go back
        </Button>}
      </div>
    </div>
  );
}

export class GlobalErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[GlobalErrorBoundary]", error, info.componentStack);
  }

  componentDidUpdate(previousProps: Props) {
    if (
      this.state.hasError &&
      previousProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, error: undefined });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <ErrorScreen
          error={this.state.error}
          onRetry={() => this.setState({ hasError: false })}
        />
      );
    }
    return this.props.children;
  }
}
