import { TasksApplication } from "@/features/spectra/calendar/ui/tasks-application";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/** Everything to do, grouped by when it is due (docs/workspace/04, "Tasks"). */
export default function TasksPage() {
  return <TasksApplication />;
}
