import { PageSkeleton } from "@/components/ui/page-skeletons";
import { LoadingRows } from "@/components/ui/page-state";

export default function Loading() {
  return (
    <PageSkeleton title="">
      <LoadingRows count={8} label="Opening the workspace" className="mt-6" />
    </PageSkeleton>
  );
}
