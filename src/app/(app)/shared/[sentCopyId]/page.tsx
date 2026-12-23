import { SentCopyReader } from "@/features/spectra/sharing/sent-copy-reader";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Made the first time each address is asked for, then kept until the next release. */
export const generateStaticParams = () => [];

/** A copy someone sent, read as it was sent (docs/workspace/11). */
export default async function SentCopyPage({ params }: { params: Promise<{ sentCopyId: string }> }) {
  const { sentCopyId } = await params;
  return <SentCopyReader sentCopyId={sentCopyId} />;
}
