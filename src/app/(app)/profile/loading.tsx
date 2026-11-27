import { PageSkeleton } from "@/components/ui/page-skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageSkeleton title="Profile">
      <div className="profile-page mt-6">
        <Skeleton className="h-[340px] w-full max-w-[1040px]" />
      </div>
    </PageSkeleton>
  );
}
