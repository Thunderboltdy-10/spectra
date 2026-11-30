import { DevicesSkeleton, PageSkeleton } from "@/components/ui/page-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="Connections">
      <DevicesSkeleton />
    </PageSkeleton>
  );
}
