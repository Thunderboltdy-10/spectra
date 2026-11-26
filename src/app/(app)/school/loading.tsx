import { PageSkeleton } from "@/components/ui/page-skeletons";
import { TicketsSkeleton, WeekStripSkeleton } from "@/features/spectra/school/school-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="School" lead>
      <div className="mt-14">
        <WeekStripSkeleton />
      </div>
      <TicketsSkeleton />
    </PageSkeleton>
  );
}
