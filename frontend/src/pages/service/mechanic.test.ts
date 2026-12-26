import { describe, expect, it } from "vitest";

import type { MyVehicle, MyWork } from "../../api/types";
import { foundVehicles, isLate, knownReading, waitsFor } from "./mechanic";

const work = (over: Partial<MyWork> = {}): MyWork => ({
  id: "w",
  version: 1,
  name: "Замена масла",
  system_work: null,
  state: "planned",
  actual_start: null,
  actual_end: null,
  comment: "",
  end_reason: "",
  awaiting_client: false,
  parts: [],
  photos: [],
  ...over,
});

const vehicle = (over: Partial<MyVehicle> = {}): MyVehicle => ({
  id: "o",
  version: 1,
  number: 15,
  state: "accepted",
  reason: "Плановое ТО",
  location_id: "l",
  post_name: "Пост 1",
  waits: [],
  accepted_at: "2026-12-26T03:00:00Z",
  planned_start: null,
  planned_end: null,
  vehicle_card_id: "v",
  vehicle_name: "Honda PCX",
  plate: "1กข 1234",
  odometer_unit: "km",
  odometer: null,
  findings: 0,
  may_work: true,
  jobs: [work()],
  ...over,
});

describe("the screen of a mechanic", () => {
  it("says why a work is not begun yet", () => {
    expect(waitsFor(vehicle(), work())).toBeNull();
    expect(waitsFor(vehicle({ state: "in_progress" }), work())).toBeNull();
    expect(waitsFor(vehicle({ state: "planned" }), work())).toBe("vehicle");
    expect(waitsFor(vehicle({ state: "planned" }), work({ awaiting_client: true }))).toBe("client");
  });

  it("puts in only the odometer read during this service", () => {
    const at = (measured_at: string) => vehicle({ odometer: { value: "10500.0", measured_at } });
    expect(knownReading(at("2026-12-26T05:00:00Z"))).toBe("10500");
    expect(knownReading(at("2026-12-20T05:00:00Z"))).toBe("");
    expect(knownReading(vehicle())).toBe("");
  });

  it("is searched by the vehicle, the plate, the number and the works", () => {
    const list = [vehicle(), vehicle({ id: "p", number: 7, vehicle_name: "Yamaha NMAX", plate: "AB 9", reason: "Стук", jobs: [work({ name: "Замена колодок" })] })];
    const ids = (q: string) => foundVehicles(list, q).map((v) => v.id);
    expect(ids(" ")).toEqual(["o", "p"]);
    expect(ids("pcx")).toEqual(["o"]);
    expect(ids("ab 9")).toEqual(["p"]);
    expect(ids("7")).toEqual(["p"]);
    expect(ids("колодок")).toEqual(["p"]);
    expect(ids("замена")).toEqual(["o", "p"]);
    expect(ids("нет такого")).toEqual([]);
  });

  it("marks a vehicle whose time is over", () => {
    const now = new Date("2026-12-26T10:00:00Z");
    expect(isLate(vehicle({ planned_end: "2026-12-26T09:59:00Z" }), now)).toBe(true);
    expect(isLate(vehicle({ planned_end: "2026-12-26T10:01:00Z" }), now)).toBe(false);
    expect(isLate(vehicle(), now)).toBe(false);
  });
});
