import { PageSkeleton, SettingsSkeleton } from "@/components/ui/page-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="Settings" description="Changes follow your account and apply at once, everywhere you use Spectra.">
      <div className="mt-6 max-w-[1080px]">
        <SettingsSkeleton />
      </div>
    </PageSkeleton>
  );
}
