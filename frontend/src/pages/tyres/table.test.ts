import { describe, expect, it } from "vitest";

import type { TyrePrice } from "../../api/types";
import { cellKey, changedCells, tableOf } from "./table";

const price = (radius: string | null, value: string, location: string | null = null): TyrePrice => ({
  work_id: "w",
  vehicle_type_id: "car",
  radius,
  location_id: location,
  price: value,
  currency: "THB",
});

describe("the table of prices", () => {
  it("shows the prices of a location over those of the company", () => {
    const catalog = { radii: ["16", "17"], prices: [price("16", "1000"), price("22.5", "3000"), price("16", "1300", "patong"), price(null, "5")] };
    const table = tableOf(catalog, { id: "w", by_radius: true }, "patong");
    // A radius that is not in the list any more is still seen while it has a price.
    expect(table.rows).toEqual(["16", "17", "22.5"]);
    expect([...table.own]).toEqual([["car/16", "1300"]]);
    expect(table.common.get(cellKey("car", "16"))).toBe("1000");
    expect(tableOf(catalog, { id: "w", by_radius: false }, null).rows).toEqual([null]);
  });

  it("sends only what differs, with what stood there", () => {
    const own = new Map([
      ["car/16", "1000"],
      ["car/17", "1200"],
    ]);
    expect(changedCells({ "car/16": "1000.00", "car/17": "", "car/18": " 1 500,5 ", "suv/": "7", "suv/16": "" }, own)).toEqual([
      { vehicle_type_id: "car", radius: "17", price: null, was: "1200" },
      { vehicle_type_id: "car", radius: "18", price: "1500.5", was: null },
      { vehicle_type_id: "suv", radius: null, price: "7", was: null },
    ]);
  });
});
