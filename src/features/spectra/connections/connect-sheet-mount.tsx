"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { toast } from "@/components/ui/toast";
import { PROVIDER_NAME, type Ability, type CloudProvider } from "../connectors/cloud-links";
import { clearPendingSignIn, usePendingSignIn } from "../connectors/start-connect";
import { readyPart, usePartHere } from "../shell/ready-part";
import { ABILITY_ORDER, openConnectSheet, showConnected, useBringing, useConnectSheet } from "./connect-sheet-store";

const ConnectSheet = readyPart(() => import("./connect-sheet").then((module) => module.ConnectSheet), () => null);

const RETURNS: Record<string, { tone: "error" | "info"; text: string; retry?: boolean }> = {
  cancelled: { tone: "info", text: "Nothing was connected.", retry: true },
  failed: { tone: "error", text: "That didn't connect. Try again.", retry: true },
  expired: { tone: "error", text: "That sign-in took too long.", retry: true },
  unavailable: { tone: "info", text: "This isn't set up on this Spectra yet. Ask whoever runs it to add the keys." },
  scope: { tone: "error", text: "Spectra wasn't given access to your files. Connect again and leave that box ticked.", retry: true },
  school: { tone: "error", text: "Your school's account doesn't allow outside apps yet. Ask your school's IT, or connect a personal account.", retry: true },
};

/**
 * Mounted once by the shell. Opens on `?add=1` (any page's "Connect"),
 * shows the provider's answer on `?connector=…`, and otherwise waits for
 * `openConnectSheet`.
 */
export function ConnectSheetMount() {
  return (
    <Suspense fallback={null}>
      <ConnectSheetAddress />
      <SignInWatch />
      <ConnectSheetHost />
    </Suspense>
  );
}

function ConnectSheetAddress() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    const outcome = params.get("connector");
    const add = params.get("add") === "1" && pathname.startsWith("/connections");
    if (!outcome && !add) return;
    const url = new URL(window.location.href);
    const again = params.get("again") === "1";
    for (const key of ["connector", "connection", "add", "provider", "use", "again"]) url.searchParams.delete(key);
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    if (add) {
      const provider = params.get("provider");
      openConnectSheet({
        ...(provider === "google" || provider === "microsoft" || provider === "notion" ? { provider } : {}),
        ticked: (params.get("use") ?? "").split(",").filter((entry): entry is Ability => (ABILITY_ORDER as readonly string[]).includes(entry)),
      });
      return;
    }
    const [provider, result] = (outcome ?? "").split("-") as [CloudProvider, string];
    settleSignIn(provider, result, params.get("connection"), again);
  }, [params, pathname, router]);
  return null;
}

/** How a provider's sign-in ended, said once: the Connected step, or a toast. */
function settleSignIn(provider: CloudProvider, result: string, connectionId: string | null, again: boolean) {
  if (!(provider in PROVIDER_NAME)) return;
  if (result === "connected" && connectionId) {
    if (again) setTimeout(() => toast.success(`${PROVIDER_NAME[provider]} is connected again.`), 0);
    else showConnected(provider, connectionId);
    return;
  }
  const said = RETURNS[result];
  if (!said) return;
  // The toaster mounts after the page, so this waits a tick.
  setTimeout(
    () =>
      toast[said.tone](`${PROVIDER_NAME[provider]}: ${said.text}`, said.retry ? { action: { label: "Try again", onClick: () => openConnectSheet({ provider }) } } : undefined),
    0,
  );
}

/**
 * In the desktop app the provider's sign-in ends in the person's own browser;
 * this window learns how it ended from the sign-in's record, live.
 */
function SignInWatch() {
  const pending = usePendingSignIn();
  const ended = useQuery(api.connectorSignIns.outcome, pending ? { watch: pending.watch } : "skip");
  useEffect(() => {
    if (!pending || !ended) return;
    clearPendingSignIn();
    settleSignIn(ended.provider as CloudProvider, ended.outcome, ended.connectionId, pending.again);
  }, [pending, ended]);
  return null;
}

/** The sheet stays once it has opened, so it can also be seen closing. */
function ConnectSheetHost() {
  const sheet = useConnectSheet();
  const bringing = useBringing();
  const wanted = Boolean(sheet) || Boolean(bringing);
  const [opened, setOpened] = useState(wanted);
  if (wanted && !opened) setOpened(true);
  const here = usePartHere(ConnectSheet, wanted);
  return here && opened ? <ConnectSheet /> : null;
}
