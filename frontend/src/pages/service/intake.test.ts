import { describe, expect, it } from "vitest";

import type { IntakeRecord, IntakeVehicle } from "../../api/types";
import { insideNow, recordsOf, refusalOf, typedAs } from "./intake";

const record = (change: Partial<IntakeRecord>): IntakeRecord => ({
  id: "r",
  version: 1,
  number: 1,
  state: "planned",
  reason: "Oil",
  is_internal: false,
  location_id: "l",
  post_id: null,
  planned_start: null,
  ...change,
});
const vehicle = (change: Partial<IntakeVehicle>): IntakeVehicle => ({
  id: "v",
  name: "Toyota Vios",
  plate: "กข 1234",
  vin: "",
  relation: "client",
  state: "active",
  location_id: null,
  in_warehouse: false,
  exact: true,
  client: null,
  current: [],
  visits: [],
  visits_count: 0,
  findings: [],
  ...change,
});

describe("the intake of a vehicle", () => {
  it("puts what was typed into the field it belongs to", () => {
    expect(typedAs(" กข 1234 ")).toEqual({ plate: "กข 1234", vin: "" });
    expect(typedAs("jtdbr32e-720012345")).toEqual({ plate: "", vin: "JTDBR32E720012345" });
    // A name or an ID of the system is not a plate.
    expect(typedAs("Vios")).toEqual({ plate: "", vin: "" });
    expect(typedAs("VHL-7KQ2M9XA")).toEqual({ plate: "", vin: "" });
  });

  it("offers the nearest record first and only those with a location", () => {
    const found = recordsOf(
      vehicle({
        current: [
          record({ id: "later", number: 2, planned_start: "2026-12-27T10:00:00+07:00" }),
          record({ id: "untimed", number: 1 }),
          record({ id: "outside", number: 5, location_id: null }),
          record({ id: "today", number: 3, planned_start: "2026-12-25T10:00:00+07:00" }),
          record({ id: "inside", number: 4, state: "in_progress" }),
        ],
      }),
    );
    expect(found.map((r) => r.id)).toEqual(["today", "later", "untimed"]);
  });

  it("does not accept a vehicle twice, nor one out of use", () => {
    expect(insideNow(vehicle({ current: [record({})] }))).toBeNull();
    expect(insideNow(vehicle({ current: [record({}), record({ id: "in", state: "accepted" })] }))?.id).toBe("in");
    expect(refusalOf(vehicle({}))).toBeNull();
    expect(refusalOf(vehicle({ state: "archived" }))).toBe("vehicle_archived");
    expect(refusalOf(vehicle({ in_warehouse: true }))).toBe("vehicle_in_warehouse");
  });
});
