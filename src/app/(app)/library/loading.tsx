import { PageSkeleton } from "@/components/ui/page-skeletons";
import { LibraryShelfSkeleton } from "@/features/spectra/organization/library-shelf-skeleton";

export default function Loading() {
  return (
    <PageSkeleton title="Library" description="Everything you have made, filed where you put it.">
      <div className="mt-8">
        <LibraryShelfSkeleton />
      </div>
    </PageSkeleton>
  );
}
