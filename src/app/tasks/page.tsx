import { redirect } from "next/navigation";

/** /tasks is the Calendar's Tasks page. */
export default function TasksAlias() {
  redirect("/calendar/tasks");
}
