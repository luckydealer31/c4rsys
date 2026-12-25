import { describe, expect, it } from "vitest";

import type { Location } from "../../api/types";
import { axisOf, closedHours, linesOf, movedTo, openHours, periodOf, spanOn, weekOf } from "./appointments";

const PHUKET = "Asia/Bangkok";

describe("the schedule of the posts", () => {
  it("counts a record by the clock of the location, not of the device", () => {
    // 20:00–23:30 UTC of the 24th is 03:00–06:30 of the 25th on Phuket.
    const record = ["2026-12-24T20:00:00Z", "2026-12-24T23:30:00Z"] as const;
    expect(spanOn(...record, "2026-12-25", PHUKET)).toEqual({ from: 180, to: 390 });
    expect(spanOn(...record, "2026-12-24", PHUKET)).toBeNull();
    expect(spanOn(...record, "2026-12-24", "UTC")).toEqual({ from: 1200, to: 1410 });
  });

  it("cuts a record of several days by the day", () => {
    const record = ["2026-12-24T10:00:00+07:00", "2026-12-26T12:00:00+07:00"] as const;
    expect(spanOn(...record, "2026-12-24", PHUKET)).toEqual({ from: 600, to: 1440 });
    expect(spanOn(...record, "2026-12-25", PHUKET)).toEqual({ from: 0, to: 1440 });
    expect(spanOn(...record, "2026-12-26", PHUKET)).toEqual({ from: 0, to: 720 });
    // Ended at midnight, it takes nothing of the next day.
    expect(spanOn("2026-12-24T22:00:00+07:00", "2026-12-25T00:00:00+07:00", "2026-12-25", PHUKET)).toBeNull();
  });

  it("takes the hours of the service, the exception of a date first", () => {
    const day = [{ from: "09:00", to: "13:00" }, { from: "14:00", to: "18:00" }];
    const location = {
      schedule: { weekly: { fri: [{ from: "00:00", to: "24:00" }] }, exceptions: [], version: 1 },
      contexts: [
        { type: "service", schedule: { own: { weekly: { fri: day }, exceptions: [{ date: "2026-12-25", intervals: [] }] } } },
      ],
    } as unknown as Location;
    expect(openHours(location, "2026-12-18")).toEqual([{ from: 540, to: 780 }, { from: 840, to: 1080 }]);
    expect(openHours(location, "2026-12-25")).toEqual([]);
    const inherited = { ...location, contexts: [{ type: "service", schedule: { own: null } }] } as unknown as Location;
    expect(openHours(inherited, "2026-12-25")).toEqual([{ from: 0, to: 1440 }]);
  });

  it("draws the working hours, widened to what is recorded outside them", () => {
    const open = [{ from: 540, to: 780 }, { from: 840, to: 1080 }];
    expect(axisOf(open, [])).toEqual({ from: 540, to: 1080 });
    const axis = axisOf(open, [{ from: 1050, to: 1170 }]);
    expect(axis).toEqual({ from: 540, to: 1200 });
    expect(closedHours(open, axis)).toEqual([{ from: 780, to: 840 }, { from: 1080, to: 1200 }]);
    // A closed day is drawn whole, and none of it is working time.
    expect(closedHours([], axisOf([], []))).toEqual([{ from: 0, to: 1440 }]);
  });

  it("puts the records that meet one under another", () => {
    expect(linesOf([{ from: 0, to: 60 }, { from: 30, to: 90 }, { from: 60, to: 120 }, { from: 90, to: 100 }])).toEqual([0, 1, 0, 1]);
  });

  it("moves a record without changing how long it lasts", () => {
    const record = { planned_start: "2026-12-25T10:00:00+07:00", planned_end: "2026-12-25T12:30:00+07:00" };
    expect(movedTo(record, "2026-12-26", 23 * 60, PHUKET)).toEqual({ start: "2026-12-26T23:00", end: "2026-12-27T01:30" });
    // Dragged over the beginning of the day.
    expect(movedTo(record, "2026-12-26", -30, PHUKET)).toEqual({ start: "2026-12-25T23:30", end: "2026-12-26T02:00" });
  });

  it("asks for the days of every location at once", () => {
    expect(weekOf("2026-12-25")[0]).toBe("2026-12-22");
    expect(weekOf("2026-12-29")[6]).toBe("2027-01-01");
    expect(periodOf(["2026-12-25"], [PHUKET, "Europe/Moscow"])).toEqual({
      from: "2026-12-24T17:00:00.000Z",
      to: "2026-12-25T21:00:00.000Z",
    });
  });
});
