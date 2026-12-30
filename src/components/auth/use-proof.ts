"use client";

import { useState } from "react";
import { useClerk } from "@clerk/nextjs";
import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import { sentence } from "@/features/spectra/code/projects/words";
import { useDesktop } from "@/features/spectra/desktop/desktop";

type Session = NonNullable<ReturnType<typeof useClerk>["session"]>;
type Check = Awaited<ReturnType<Session["startVerification"]>>;
type Way = NonNullable<Check["supportedFirstFactors"]>[number] | NonNullable<Check["supportedSecondFactors"]>[number];

/** The ways a person can show it here, the quickest first. Signing in with Google or Microsoft isn't one: they sign in again. */
const HERE = ["password", "passkey", "totp", "email_code", "phone_code", "backup_code"] as const;
type Kind = (typeof HERE)[number];
const waysOf = (all: readonly Way[] | null) => HERE.flatMap((kind) => all?.find((way) => way.strategy === kind) ?? []);

export type Step =
  | { is: "before" }
  | { is: "way"; kind: Kind; /** Where the code went. */ to?: string }
  /** Nothing of it works in this page. */
  | { is: "sign-in"; from: "here" | "browser" };

/** The server's answer when it wants a proof first (lib/fresh-proof.ts). */
export const asksForProof = (body: unknown) => (body as { clerk_error?: { reason?: string } } | null)?.clerk_error?.reason === "reverification-error";

const NOT_YET = "That was too soon after the last check. Wait a minute, then try again.";

/** Why the server didn't do it, in its own words. */
class ServerSaid extends Error {}

function whyNot(error: unknown) {
  const code = isClerkAPIResponseError(error) ? error.errors[0]?.code : undefined;
  if (code === "form_password_incorrect") return "That isn’t your password.";
  if (code === "form_code_incorrect") return "That isn’t the code.";
  if (code === "verification_expired") return "That code has run out. Try again for a new one.";
  if (code === "too_many_requests" || code === "user_locked") return "Too many tries. Wait a little, then try again.";
  return error instanceof ServerSaid ? error.message : "That didn’t work. Try again.";
}

/**
 * Has the person show that it is them, with what they sign in with, and tells
 * the server. What they type goes to Clerk and nowhere else, and the server
 * believes only what Clerk says.
 */
export function useProof(server: () => Promise<boolean>, onYes: () => void) {
  const clerk = useClerk();
  const inApp = Boolean(useDesktop());
  const [step, setStep] = useState<Step>({ is: "before" });
  const [trouble, setTrouble] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ways, setWays] = useState<{ all: readonly Way[]; at: number; second: boolean }>({ all: [], at: 0, second: false });

  const doing = async (work: () => Promise<void>) => {
    setBusy(true);
    setTrouble(null);
    try {
      await work();
    } catch (error) {
      setTrouble(whyNot(error));
    } finally {
      setBusy(false);
    }
  };
  const session = () => {
    if (!clerk.session) throw new Error("Signed out.");
    return clerk.session;
  };

  /** Whether the server did it now. */
  const tell = async () => {
    const done = await server().catch((error: unknown) => {
      throw new ServerSaid(sentence(error));
    });
    if (done) onYes();
    return done;
  };

  const show = async (all: readonly Way[], at: number, second: boolean) => {
    const way = all[at];
    setWays({ all, at, second });
    if (!way) return setStep({ is: "sign-in", from: inApp ? "browser" : "here" });
    if (way.strategy === "email_code") await session().prepareFirstFactorVerification({ strategy: "email_code", emailAddressId: way.emailAddressId });
    if (way.strategy === "phone_code") {
      const phone = { strategy: "phone_code", phoneNumberId: way.phoneNumberId } as const;
      await (second ? session().prepareSecondFactorVerification(phone) : session().prepareFirstFactorVerification(phone));
    }
    setStep({ is: "way", kind: way.strategy as Kind, ...("safeIdentifier" in way ? { to: way.safeIdentifier } : {}) });
  };

  const goOn = async (check: Check) => {
    if (check.status === "needs_first_factor") return await show(waysOf(check.supportedFirstFactors), 0, false);
    if (check.status === "needs_second_factor") return await show(waysOf(check.supportedSecondFactors), 0, true);
    // The proof is in the session's next token.
    await session().getToken({ skipCache: true });
    if (await tell()) return;
    setStep({ is: "before" });
    setTrouble(NOT_YET);
  };

  return {
    step,
    trouble,
    busy,
    start: () => doing(async () => {
      if (!(await tell())) await goOn(await session().startVerification({ level: "multi_factor" }));
    }),
    another: () => doing(() => show(ways.all, ways.at + 1, ways.second)),
    show: (typed: string) => doing(async () => {
      if (step.is !== "way") return;
      const { kind } = step;
      if (kind === "passkey") return await goOn(await session().verifyWithPasskey());
      if (kind === "password") return await goOn(await session().attemptFirstFactorVerification({ strategy: kind, password: typed }));
      const code = typed.replace(/\s/g, "");
      if (kind === "email_code" || (kind === "phone_code" && !ways.second)) return await goOn(await session().attemptFirstFactorVerification({ strategy: kind, code }));
      await goOn(await session().attemptSecondFactorVerification({ strategy: kind, code }));
    }),
    signInAgain: () => doing(() => clerk.signOut({ redirectUrl: `/sign-in?redirect_url=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}` })),
  };
}
