import type { Location, PostRecord, Schedule } from "../../api/types";
import { fromLocalInput, toLocalInput } from "../../time";

/** The arithmetic of the schedule of the posts. A place on it is a day («2026-12-25») and a
 * minute of that day, both by the clock of the location (§ 4.2.1), whatever the device shows. */

export const DAY_MINUTES = 24 * 60;
/** A dragged record and a pressed free time stand on a quarter of an hour. */
export const STEP = 15;

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const two = (value: number) => String(value).padStart(2, "0");

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The week has the chosen day in the middle, as in the schedule of the vehicles. */
export function weekOf(day: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(day, i - 3));
}

export function clock(minute: number): string {
  return `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;
}

export function minutesOf(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

export type Span = { from: number; to: number };

/** The part of [start, end) that falls on a day of the location; null — none of it. */
export function spanOn(start: string, end: string, day: string, zone: string): Span | null {
  const at = (value: string) => {
    const [date = "", time = "00:00"] = toLocalInput(new Date(value), zone).split("T");
    return date < day ? 0 : date > day ? DAY_MINUTES : minutesOf(time);
  };
  const span = { from: at(start), to: at(end) };
  return span.to > span.from ? span : null;
}

/** When the service of a location is open on a day: by its own schedule or by that of the
 * location (§ 4.2.3), the exception of the date first. */
export function openHours(location: Location, day: string): Span[] {
  const context = location.contexts.find((c) => c.type === "service");
  const schedule: Schedule = context?.schedule.own ?? location.schedule;
  const exception = schedule.exceptions.find((item) => item.date === day);
  const weekday = DAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? "mon";
  return (exception ? exception.intervals : (schedule.weekly[weekday] ?? []))
    .map((item) => ({ from: minutesOf(item.from), to: minutesOf(item.to) }))
    .sort((a, b) => a.from - b.from);
}

/** The hours a day is drawn by: the working ones, widened to every record of the day; a closed
 * day and a service open round the clock — the whole day. */
export function axisOf(open: Span[], records: Span[]): Span {
  if (open.length === 0) return { from: 0, to: DAY_MINUTES };
  const all = [...open, ...records];
  return {
    from: Math.floor(Math.min(...all.map((s) => s.from)) / 60) * 60,
    to: Math.ceil(Math.max(...all.map((s) => s.to)) / 60) * 60,
  };
}

/** What of the drawn hours is not working time. */
export function closedHours(open: Span[], axis: Span): Span[] {
  const closed: Span[] = [];
  let at = axis.from;
  for (const span of open) {
    if (span.from > at) closed.push({ from: at, to: Math.min(span.from, axis.to) });
    at = Math.max(at, span.to);
  }
  if (at < axis.to) closed.push({ from: at, to: axis.to });
  return closed;
}

/** Records of one place that meet stand one under another: the number of the line of each. The
 * general zone holds any number of vehicles (§ 16.3.4); on a post only a late one meets the next. */
export function linesOf(spans: Span[]): number[] {
  const ends: number[] = [];
  return spans.map((span) => {
    const free = ends.findIndex((end) => end <= span.from);
    const line = free < 0 ? ends.length : free;
    ends[line] = span.to;
    return line;
  });
}

export function snap(minute: number): number {
  return Math.round(minute / STEP) * STEP;
}

/** The plan of a record begun at another minute of another day: it lasts as long as it did.
 * As values of the fields of a date with a time, by the clock of the location. */
export function movedTo(
  record: Pick<PostRecord, "planned_start" | "planned_end">,
  day: string,
  minute: number,
  zone: string,
): { start: string; end: string } {
  const lasts = Date.parse(record.planned_end ?? "") - Date.parse(record.planned_start ?? "");
  const begins = addDays(day, Math.floor(minute / DAY_MINUTES));
  const start = `${begins}T${clock(((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES)}`;
  return { start, end: toLocalInput(new Date(Date.parse(fromLocalInput(start, zone)) + lasts), zone) };
}

/** The period asked from the server: the chosen days by the clock of every location at once. */
export function periodOf(days: string[], zones: string[]): { from: string; to: string } {
  const first = days[0] ?? "";
  const after = addDays(days[days.length - 1] ?? first, 1);
  const starts = zones.map((zone) => fromLocalInput(`${first}T00:00`, zone)).sort();
  const ends = zones.map((zone) => fromLocalInput(`${after}T00:00`, zone)).sort();
  return { from: starts[0] ?? "", to: ends[ends.length - 1] ?? "" };
}
