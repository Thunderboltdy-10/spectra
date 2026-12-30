"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useAuth, useUser } from "@clerk/nextjs";
import { usePathname } from "next/navigation";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useAccountSession } from "@/features/spectra/data/shared-queries";
import { Button } from "@/components/ui/button";
import { AuthShell } from "@/components/auth/auth-shell";
import { useSignOut } from "@/components/use-sign-out";

/*
 * Spectra opens only for an account that belongs to a school (or a platform
 * operator). A first sign-in makes the account here, once; an email nobody
 * invited is refused by the backend and told so, and an account with no
 * school is shown how to join one instead of an app full of failed reads.
 */

type Registration = "idle" | "pending" | "refused" | "in-use" | "failed";

async function register(): Promise<Registration> {
  try {
    const response = await fetch("/api/spectra/administration?action=identity", { cache: "no-store" });
    if (response.ok) return "pending";
    const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
    if (body?.error?.code === "IDENTITY_NOT_INVITED") return "refused";
    if (body?.error?.code === "IDENTITY_EMAIL_IN_USE") return "in-use";
    return "failed";
  } catch {
    return "failed";
  }
}

function Blocked({
  title,
  detail,
  email,
  action,
}: {
  title: string;
  detail: string;
  email?: string;
  action?: ReactNode;
}) {
  const signOut = useSignOut();
  return (
    <AuthShell home="joining">
      <div role="alert">
        <h1 className="auth-title">{title}</h1>
        <p className="auth-lede">{detail}</p>
        {email ? (
          <p className="mt-3 text-ui text-[var(--text-secondary)]">
            Signed in as <span className="font-medium text-[var(--text-primary)]">{email}</span>
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        {action}
        <Button size="lg" variant={action ? "ghost" : "secondary"} className="w-full" onClick={() => void signOut("/sign-in")}>
          Sign out
        </Button>
      </div>
    </AuthShell>
  );
}

/**
 * Asks which school the person is from, so the platform team can add them.
 * Once said, it shows what they said and lets them change it.
 */
function SchoolAsk() {
  const saved = useQuery(api.landingRequests.mySchool, {});
  const save = useMutation(api.landingRequests.setMySchool);
  const [school, setSchool] = useState("");
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  if (saved === undefined) return null;
  if (saved && !editing)
    return (
      <div className="flex flex-col gap-1.5 rounded-control border border-[var(--border-default)] bg-[var(--bg-elevated)] px-4 py-3">
        <p className="text-ui text-[var(--text-primary)]">
          We&apos;ll add you to <span className="font-medium">{saved}</span> and email you when it&apos;s ready.
        </p>
        <button
          type="button"
          className="self-start text-caption font-medium text-[var(--text-secondary)] underline underline-offset-2"
          onClick={() => {
            setSchool(saved);
            setEditing(true);
          }}
        >
          Change school
        </button>
      </div>
    );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!school.trim()) return;
        setState("saving");
        void save({ school })
          .then(() => {
            setState("idle");
            setEditing(false);
          })
          .catch(() => setState("error"));
      }}
    >
      <label className="text-ui font-medium text-[var(--text-primary)]" htmlFor="account-gate-school">
        Your school
      </label>
      <input
        id="account-gate-school"
        value={school}
        onChange={(event) => setSchool(event.target.value)}
        autoComplete="organization"
        maxLength={300}
        placeholder="School name and city"
        className="h-11 rounded-control border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-body text-[var(--text-primary)]"
      />
      {state === "error" ? (
        <p role="alert" className="text-caption text-[var(--danger)]">
          That didn&apos;t send. Try again.
        </p>
      ) : null}
      <Button variant="primary" size="lg" className="w-full" type="submit" disabled={state === "saving" || !school.trim()}>
        Send
      </Button>
    </form>
  );
}

/**
 * A signed-in person with no school who has an invitation waiting: it is taken
 * up at once, no link or button needed, and the app reloads into the school.
 */
function useWaitingInvitation(enabled: boolean) {
  const accept = useMutation(api.memberships.acceptMyInvitation);
  const [state, setState] = useState<"checking" | "none">("checking");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void accept({})
      .then((result) => {
        if (!live) return;
        if (result.joined) window.location.reload();
        else setState("none");
      })
      .catch(() => {
        if (live) setState("none");
      });
    return () => {
      live = false;
    };
  }, [accept, enabled]);
  return enabled ? state : "none";
}

/**
 * Pages move inside the app without asking the server who this is, so a
 * session that ended is noticed here: the next page opened starts at sign-in
 * and comes back. Signing out itself has its own way out.
 */
function useSignInFirst(signedOut: boolean, pathname: string) {
  const at = useRef<string | null>(null);
  useEffect(() => {
    const moved = at.current !== pathname;
    at.current = pathname;
    if (!signedOut || !moved) return;
    window.location.replace(`/sign-in?redirect_url=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
  }, [pathname, signedOut]);
}

export function AccountGate({
  children,
  bare,
}: {
  children: ReactNode;
  /** The page alone, without the school shell: a school-less operator's console. */
  bare?: ReactNode;
}) {
  const { isLoaded, userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const { user } = useUser();
  const pathname = usePathname() ?? "";
  const session = useAccountSession();
  useSignInFirst(isLoaded && !userId, pathname);
  const [registration, setRegistration] = useState<Registration>("idle");
  const [attempt, setAttempt] = useState(0);
  const schoolless = Boolean(
    session &&
      !session.catalog &&
      !session.memberships.some((row) => row.status === "active" && row.school?.status !== "active"),
  );
  const waiting = useWaitingInvitation(schoolless);

  const missing = isLoaded && Boolean(userId) && isAuthenticated && session === null;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    setRegistration("pending");
    void register().then((next) => {
      if (live) setRegistration(next);
    });
    return () => {
      live = false;
    };
  }, [missing, attempt]);

  // Signed out, or still loading: the pages and the shell's own wait handle it.
  if (!userId || session === undefined || !isAuthenticated) return <>{children}</>;
  const email = session?.account.email ?? user?.primaryEmailAddress?.emailAddress ?? undefined;

  if (session === null) {
    if (registration === "refused")
      return (
        <Blocked
          title="Which school are you from?"
          detail="Spectra opens through your school. Tell us which one and we'll add you, or sign in with the email your school invited."
          email={email}
          action={<SchoolAsk />}
        />
      );
    if (registration === "in-use")
      return (
        <Blocked
          title="This email already has an account"
          detail="Another Spectra account uses this email. Sign out and sign in to that account instead."
          email={email}
        />
      );
    if (registration === "failed")
      return (
        <Blocked
          title="Your account didn't open"
          detail="Spectra couldn't set up your account just now. Check your connection, then try again."
          email={email}
          action={
            <Button variant="primary" size="lg" className="w-full" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </Button>
          }
        />
      );
    return (
      <div className="grid min-h-dvh place-items-center bg-[var(--bg-primary)] p-6" aria-busy="true">
        <p className="text-sm text-[var(--text-secondary)]" role="status">Setting up your account…</p>
      </div>
    );
  }

  // An operator with no school may still run the platform console.
  const operatorConsole = session.account.platformOperator && (pathname === "/superadmin" || pathname.startsWith("/superadmin/"));
  if (!session.catalog && operatorConsole) return <>{bare ?? children}</>;
  if (!session.catalog) {
    if (schoolless && waiting === "checking")
      return (
        <div className="grid min-h-dvh place-items-center bg-[var(--bg-primary)] p-6" aria-busy="true">
          <p className="text-sm text-[var(--text-secondary)]" role="status">Opening your school…</p>
        </div>
      );
    return (
      <Blocked
        title={schoolless ? "Which school are you from?" : "Your school is not active"}
        detail={
          schoolless
            ? "Your account isn't part of a school yet. Tell us which one and we'll add you."
            : "Your school's Spectra is switched off for now. Ask your school administrator about it."
        }
        email={email}
        action={
          <>
            {schoolless ? <SchoolAsk /> : null}
            {session.account.platformOperator ? (
              <Button asChild variant="secondary" size="lg" className="w-full">
                <Link href="/superadmin">Open the platform console</Link>
              </Button>
            ) : null}
          </>
        }
      />
    );
  }

  return <>{children}</>;
}
