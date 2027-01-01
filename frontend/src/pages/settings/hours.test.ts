import { describe, expect, it } from "vitest";

import { dayOf, intervalsOf, weekDraft, weekSummary } from "./ScheduleEditor";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const t = (key: string) => key.replace("locations.hours_", "").replace("tasks.weekday_", "d");
const week = (day: { from: string; to: string }[]) => Object.fromEntries(DAYS.map((d) => [d, day]));

describe("the hours of an application in a line", () => {
  it("round the clock", () => expect(weekSummary(weekDraft(week([{ from: "00:00", to: "24:00" }])), t)).toBe("always"));
  it("every day alike", () => expect(weekSummary(weekDraft(week([{ from: "09:00", to: "20:00" }])), t)).toBe("daily 09:00–20:00"));
  it("the days that work alike stand together", () => {
    const days = { ...week([{ from: "09:00", to: "18:00" }]), sat: [{ from: "10:00", to: "14:00" }], sun: [] };
    expect(weekSummary(weekDraft(days), t)).toBe("d1–d5 09:00–18:00 · d6 10:00–14:00 · d7 closed");
  });
  it("a break is what stands between the hours of work", () => {
    const day = [
      { from: "09:00", to: "13:00" },
      { from: "14:00", to: "18:00" },
    ];
    expect(dayOf(day)).toEqual({ from: "09:00", to: "18:00", breaks: [{ from: "13:00", to: "14:00" }] });
    expect(intervalsOf(dayOf(day))).toEqual(day);
    expect(weekSummary(weekDraft(week(day)), t)).toBe("daily 09:00–18:00, break 13:00–14:00");
  });
  it("a day off has no hours", () => {
    expect(dayOf([])).toBeNull();
    expect(intervalsOf(null)).toEqual([]);
  });
});
