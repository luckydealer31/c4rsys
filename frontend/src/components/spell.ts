import type { TFunction } from "i18next";

const HOUR = 60;
const DAY = 24 * HOUR;

/** How long, in one unit as a person says it: minutes, then hours, from two days on — days.
 * Whole ones that have passed: «20 h» of 20 h 50 min. */
export function spell(minutes: number, t: TFunction): string {
  const passed = Math.max(0, Math.floor(minutes));
  if (passed < HOUR) return t("reports.spell_minutes", { count: passed });
  if (passed < 2 * DAY) return t("reports.spell_hours", { count: Math.floor(passed / HOUR) });
  return t("service.days", { count: Math.floor(passed / DAY) });
}

export function minutesBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 60_000;
}
