/*
 * "Add to calendar" on an email (docs/workspace/05-mail.md, "What the
 * reader's actions do"): the first day the email names, with a time if one
 * follows it, read in the browser. English only; nothing found means the
 * person picks the day themselves.
 */

export type FoundWhen = { at: number; allDay: boolean; words: string; /** When the email gives an end ("3–5pm", "from 14:00 to 16:00"). */ end?: number };

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const DAY_NUMBER = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const TIME = /\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\W|$)/i;

const startOfDay = (at: number) => {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

/** `days` calendar days after `day`: a day the clocks change on is still one day. */
function daysAfter(day: number, days: number) {
  const date = new Date(day);
  date.setDate(date.getDate() + days);
  return startOfDay(date.getTime());
}

function dayAt(day: number, hours: number, minutes: number) {
  const date = new Date(day);
  date.setHours(hours, minutes, 0, 0);
  return date.getTime();
}

/** A time written just after the day ("Friday at 3pm", "12 March, 14:30"), if there is one. */
function timeAfter(text: string): { hours: number; minutes: number; words: string } | null {
  const near = text.slice(0, 28);
  const match = TIME.exec(near);
  if (!match) return null;
  const [words, hourText, minuteText, half] = match;
  // A bare number is a time only with a colon, a.m./p.m. or "at".
  if (!minuteText && !half && !/^at\s/i.test(words)) return null;
  let hours = Number(hourText);
  const minutes = minuteText ? Number(minuteText) : 0;
  if (hours > 23 || minutes > 59) return null;
  const pm = half ? /^p/i.test(half) : false;
  if (half && hours > 12) return null;
  if (pm && hours < 12) hours += 12;
  if (half && !pm && hours === 12) hours = 0;
  return { hours, minutes, words: words.trim() };
}

/** The end of a time range written right after its start: "–5pm", "to 16:00", "until 4.30". */
function endAfter(text: string, start: { hours: number; minutes: number }): { hours: number; minutes: number; words: string } | null {
  const match = /^\s*(?:-|–|—|to|till|until)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\W|$)/i.exec(text);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  if (hours > 23 || minutes > 59 || (match[3] && hours > 12)) return null;
  const half = match[3];
  if (half) {
    const pm = /^p/i.test(half);
    if (pm && hours < 12) hours += 12;
    if (!pm && hours === 12) hours = 0;
  } else if (start.hours >= 12 && hours < 12) hours += 12; // "2pm to 4": 4 in the afternoon.
  if (hours * 60 + minutes <= start.hours * 60 + start.minutes) return null;
  return { hours, minutes, words: match[0].trim() };
}

export function findWhen(text: string, now = Date.now()): FoundWhen | null {
  const plain = text.replace(/\s+/g, " ");
  const today = startOfDay(now);
  const candidates: { index: number; day: number; words: string }[] = [];

  const relative = /\b(today|tonight|tomorrow)\b/i.exec(plain);
  if (relative) {
    const word = relative[1].toLowerCase();
    candidates.push({ index: relative.index, day: word === "tomorrow" ? daysAfter(today, 1) : today, words: relative[0] });
  }

  const weekday = new RegExp(String.raw`\b(?:on\s+|next\s+|this\s+)?(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\b`, "i").exec(plain);
  if (weekday && /day\b/i.test(weekday[0])) {
    const wanted = WEEKDAYS.findIndex((name) => name.startsWith(weekday[1].toLowerCase().slice(0, 3)));
    const current = new Date(today).getDay();
    let ahead = (wanted - current + 7) % 7;
    if (/^next\s/i.test(weekday[0]) && ahead === 0) ahead = 7;
    candidates.push({ index: weekday.index, day: daysAfter(today, ahead), words: weekday[0] });
  }

  const dayMonth = new RegExp(String.raw`\b${DAY_NUMBER}(?:\s+of)?\s+${MONTH}\b(?:,?\s+(\d{4}))?`, "i").exec(plain);
  const monthDay = new RegExp(String.raw`\b${MONTH}\s+${DAY_NUMBER}\b(?:,?\s+(\d{4}))?`, "i").exec(plain);
  for (const [match, dayIndex, monthIndex] of [
    [dayMonth, 1, 2],
    [monthDay, 2, 1],
  ] as const) {
    if (!match) continue;
    const date = Number(match[dayIndex]);
    const month = MONTHS.indexOf(match[monthIndex].toLowerCase().slice(0, 3));
    if (date < 1 || date > 31 || month < 0) continue;
    const year = match[3] ? Number(match[3]) : new Date(today).getFullYear();
    let day = new Date(year, month, date).getTime();
    if (new Date(day).getDate() !== date) continue;
    // "12 March" in December means next year's.
    if (!match[3] && day < daysAfter(today, -30)) day = new Date(year + 1, month, date).getTime();
    candidates.push({ index: match.index, day, words: match[0] });
  }

  const first = candidates.sort((a, b) => a.index - b.index)[0];
  if (!first) return null;
  const rest = plain.slice(first.index + first.words.length);
  const time = timeAfter(rest);
  if (!time) return { at: first.day, allDay: true, words: first.words.trim() };
  const afterTime = rest.slice(rest.indexOf(time.words) + time.words.length);
  // "3-5pm": the start takes the end's half of the day.
  const range = /^\s*(?:-|–|—|to|till|until)\s*\d{1,2}(?:[:.]\d{2})?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(afterTime);
  const half = /(am|pm|a\.m\.|p\.m\.)\s*$/i.test(time.words);
  if (range && !half && time.hours < 12 && /^p/i.test(range[1]!)) time.hours += 12;
  const end = endAfter(afterTime, time);
  const at = dayAt(first.day, time.hours, time.minutes);
  return {
    at,
    allDay: false,
    words: `${first.words.trim()} ${time.words}${end ? ` ${end.words}` : ""}`,
    ...(end ? { end: dayAt(first.day, end.hours, end.minutes) } : {}),
  };
}
