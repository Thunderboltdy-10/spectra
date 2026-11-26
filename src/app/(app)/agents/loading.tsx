import { AgentCardsSkeleton, PageSkeleton } from "@/components/ui/page-skeletons";

export default function Loading() {
  return (
    <PageSkeleton title="Agents" description="Find, make and add agents for the jobs they are good at.">
      <AgentCardsSkeleton />
    </PageSkeleton>
  );
}
