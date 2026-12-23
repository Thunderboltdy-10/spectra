import { requestSpectra } from "../../data/request";

/** Why the Calendar turned a change down, with the server's code for it. */
export class CalendarActionError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** One change to the Calendar, from any page that makes one. */
export async function calendarPost(body: Record<string, unknown>) {
  const response = await requestSpectra("/api/spectra/calendar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new CalendarActionError(
      payload?.error?.message ?? "That didn't save. Try again.",
      typeof payload?.error?.code === "string" ? payload.error.code : undefined,
    );
  return payload.data;
}
