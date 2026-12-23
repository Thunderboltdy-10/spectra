"use client";

import { useSearchParams } from "next/navigation";
import { AssignmentPage } from "@/features/spectra/sharing/assignment-page";

export function AssignmentRoute({ assignmentId }: { assignmentId: string }) {
  return <AssignmentPage assignmentId={assignmentId} handInId={useSearchParams().get("handIn") ?? undefined} />;
}
