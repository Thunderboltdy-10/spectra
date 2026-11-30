import { PageHeader } from "@/components/ui/page-header";

export default function Loading() {
  return (
    <div className="spectra-wave-y relative flex h-full min-h-0 flex-col overflow-hidden" aria-busy="true" data-spectra-app-surface="true">
      <div className="cal-head">
        <PageHeader title="Mail" />
      </div>
      <div className="mail-ghost is-page" aria-hidden>
        {Array.from({ length: 7 }, (_, index) => (
          <span key={index} style={{ ["--row-index" as string]: index }} />
        ))}
      </div>
    </div>
  );
}
