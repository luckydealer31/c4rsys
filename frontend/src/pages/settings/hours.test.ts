import { describe, expect, it } from "vitest";

import type { Schedule } from "../../api/types";
import { hoursOf } from "./ScheduleEditor";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const week = (from: string, to: string, exceptions: Schedule["exceptions"] = []): Schedule =>
  ({ weekly: Object.fromEntries(DAYS.map((d) => [d, [{ from, to }]])), exceptions, version: 1 }) as Schedule;

describe("the hours of a location in its card", () => {
  it("round the clock", () => expect(hoursOf(week("00:00", "24:00"))).toBe("24_7"));
  it("every day alike", () => expect(hoursOf(week("09:00", "20:00"))).toBe("09:00–20:00"));
  it("days that differ, are closed or have exceptions are not one line", () => {
    const own = week("09:00", "20:00");
    expect(hoursOf({ ...own, weekly: { ...own.weekly, sun: [] } })).toBeNull();
    expect(hoursOf({ ...own, weekly: Object.fromEntries(DAYS.map((d) => [d, []])) })).toBeNull();
    expect(hoursOf(week("09:00", "20:00", [{ date: "2026-12-31", intervals: [] }]))).toBeNull();
  });
});
