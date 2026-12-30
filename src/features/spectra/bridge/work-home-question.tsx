"use client";

import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SAFARI_BRIDGE_REASON, useBridgeAvailability } from "./availability";
import { sealedBrowser } from "../devices/this-mac";
import { useHomeQuestion } from "./device-works";

/**
 * Asked whenever work kept on this computer can't reach its app: nothing is
 * ever put online by itself because Spectra for desktop is closed, broken or
 * not installed.
 */
export function WorkHomeQuestion() {
  const question = useHomeQuestion();
  const availability = useBridgeAvailability();
  const router = useRouter();
  const missing = availability === "not-installed";
  const safari = !missing && sealedBrowser();
  // Inside another app nothing on this computer answers, so trying again is no choice.
  if (availability === "out-of-reach")
    return (
      <ConfirmDialog
        open={Boolean(question)}
        title="Your computer can't be reached from here"
        detail="Your artifacts are kept on your computer. Keep this one online, or make it in Spectra itself."
        confirmLabel="Keep it online"
        cancelLabel="Cancel"
        onCancel={() => question?.answer("cancel")}
        onConfirm={() => question?.answer("online")}
      />
    );
  return (
    <ConfirmDialog
      open={Boolean(question)}
      title={missing ? "Spectra for desktop isn't set up here" : "Spectra for desktop isn't open"}
      detail={
        safari
          ? `${SAFARI_BRIDGE_REASON} Or keep this one online.`
          : missing
          ? "Your artifacts are kept on your computer, so nothing is put online by itself. Install Spectra for desktop from Devices, or keep this one online."
          : question?.saving
            ? "It closed while this artifact was being saved. Open it and try again, or keep this one online."
            : "Your artifacts are kept on this computer, so nothing is put online by itself. Open Spectra for desktop and try again, or keep this one online."
      }
      confirmLabel={missing ? "Go to Computers" : "Try again"}
      cancelLabel={question?.saving ? "Later" : "Cancel"}
      other={{ label: "Keep it online", onSelect: () => question?.answer("online") }}
      onCancel={() => question?.answer("cancel")}
      onConfirm={() => {
        if (!missing) return question?.answer("retry");
        question?.answer("cancel");
        router.push("/connections/computers");
      }}
    />
  );
}
