import { redirect } from "next/navigation";

/** The old Timetable page is Calendar's Timetable view. */
export default function TimetablePage() {
  redirect("/calendar?view=timetable");
}
