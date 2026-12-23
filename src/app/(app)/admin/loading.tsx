import "../../../styles/spectra-admin.css";
import { AdminSkeleton, PageSkeleton } from "@/components/ui/page-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="School admin">
      <AdminSkeleton label="Opening school admin" />
    </PageSkeleton>
  );
}
