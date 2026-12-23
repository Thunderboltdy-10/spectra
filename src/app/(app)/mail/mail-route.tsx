"use client";

import { useSearchParams } from "next/navigation";
import { MailApplication } from "@/features/spectra/mail/ui/mail-application";

export function MailRoute() {
  const email = useSearchParams().get("email") ?? "";
  return <MailApplication openEmail={/^[a-z0-9]{10,64}$/i.test(email) ? email : undefined} />;
}
