import "../../../styles/spectra-admin.css";
import { AdminSkeleton, PageSkeleton } from "@/components/ui/page-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="Superadmin">
      <AdminSkeleton label="Opening superadmin" />
    </PageSkeleton>
  );
}
