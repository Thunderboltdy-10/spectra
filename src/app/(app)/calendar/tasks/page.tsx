import { TasksApplication } from "@/features/spectra/calendar/ui/tasks-application";

export const dynamic = "force-dynamic";

/** Everything to do, grouped by when it is due (docs/workspace/04, "Tasks"). */
export default function TasksPage() {
  return <TasksApplication />;
}
