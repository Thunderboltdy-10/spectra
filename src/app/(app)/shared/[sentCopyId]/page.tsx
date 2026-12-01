import { SentCopyReader } from "@/features/spectra/sharing/sent-copy-reader";

export const dynamic = "force-dynamic";

/** A copy someone sent, read as it was sent (docs/workspace/11). */
export default async function SentCopyPage({ params }: { params: Promise<{ sentCopyId: string }> }) {
  const { sentCopyId } = await params;
  return <SentCopyReader sentCopyId={sentCopyId} />;
}
