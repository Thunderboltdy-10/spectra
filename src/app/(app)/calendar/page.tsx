import { CalendarRoute } from "./calendar-route";

/* The page is the same file for everyone: what is in it is read in the browser, once the account is here. */
export const dynamic = "force-static";

/**
 * ?at=<epoch ms> opens the calendar on that week (a card for an event Spectra
 * added links here); ?view= opens Day, Month or Timetable instead of Week.
 */
export default function CalendarPage() {
  return <CalendarRoute />;
}
