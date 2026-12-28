"use client";

import { useEffect } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { useSpectraPreferences } from "../settings/preference-store";
import { readyPart } from "../shell/ready-part";
import { setupFinishedHere, useSetupFlow } from "./setup-state";
import { readUnsent, sendLater } from "./setup-unsent";

/** Setup is for an account's first day, so it is read only when it is due. Until it is here there is only Spectra's background. */
export const Setup = readyPart(() => import("./setup").then((module) => module.Setup), () => null);

export function SetupMount() {
  const flow = useSetupFlow();
  return (
    <>
      <Unsent />
      {flow ? <Setup key={flow} flow={flow} /> : null}
    </>
  );
}

/** What Setup was told without a connection, sent once there is one. */
function Unsent() {
  const { isAuthenticated } = useConvexAuth();
  const { preferences, accountReady, update } = useSpectraPreferences();
  const pending = preferences.integrations.setupStatus === "pending";
  const sayComputers = useMutation(api.deviceWorks.sayComputers);
  const choose = useMutation(api.deviceWorks.choose);
  useEffect(() => {
    if (!isAuthenticated || !accountReady) return;
    const send = () => {
      if (navigator.onLine === false) return;
      if (pending && setupFinishedHere()) update("integrations", { setupStatus: "done", setupStep: "" });
      const { computers, storage, storeId } = readUnsent() ?? {};
      if (computers) void sendLater({ computers }, () => sayComputers({ computers })).catch(() => undefined);
      if (storage) void sendLater({ storage, ...(storeId ? { storeId } : {}) }, () => choose({ storage, ...(storeId ? { storeId } : {}) })).catch(() => undefined);
    };
    send();
    window.addEventListener("online", send);
    return () => window.removeEventListener("online", send);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `update` is new each render; what it is sent isn't.
  }, [accountReady, choose, isAuthenticated, pending, sayComputers]);
  return null;
}
