import { MailApplication } from "@/features/spectra/mail/ui/mail-application";

export const dynamic = "force-dynamic";

/** ?email=<id> opens one email written in Spectra (a Needs you row links here). */
export default async function MailPage({ searchParams }: { searchParams: Promise<{ email?: string }> }) {
  const params = await searchParams;
  const email = typeof params.email === "string" && /^[a-z0-9]{10,64}$/i.test(params.email) ? params.email : undefined;
  return <MailApplication openEmail={email} />;
}
