import { AnalyticsSkeleton, PageSkeleton } from "@/components/ui/page-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="Analytics">
      <div className="admin-page mt-6">
        <AnalyticsSkeleton />
      </div>
    </PageSkeleton>
  );
}
