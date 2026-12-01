import { AssignmentPage } from "@/features/spectra/sharing/assignment-page";

export const dynamic = "force-dynamic";

/** One assignment: its instructions, and who has handed in (docs/workspace/11). ?handIn=<id> opens one hand-in. */
export default async function AssignmentRoute({
  params,
  searchParams,
}: {
  params: Promise<{ assignmentId: string }>;
  searchParams: Promise<{ handIn?: string }>;
}) {
  const { assignmentId } = await params;
  const { handIn } = await searchParams;
  return <AssignmentPage assignmentId={assignmentId} handInId={typeof handIn === "string" ? handIn : undefined} />;
}
