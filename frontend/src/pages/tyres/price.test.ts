import { describe, expect, it } from "vitest";

import type { TyreCatalog, TyreWork } from "../../api/types";
import examples from "../../api/tyrePriceExamples.json";
import { chosenOf, compositionBody, linePrice, linesOf, NOTHING, priceOf, sum, tablePrice, takenLines, withWheels, type Chosen } from "./price";

const work = (id: string, change: Partial<TyreWork> = {}): TyreWork => ({
  id,
  version: 1,
  name: id,
  state: "active",
  kind: "wheel",
  by_radius: true,
  surcharged: true,
  ...change,
});
const complex = work("complex", { kind: "complex" });
const balance = work("balance");
const valve = work("valve", { by_radius: false, surcharged: false });
const works = [complex, balance, valve];

const catalog: TyreCatalog = {
  radii: ["16", "17"],
  radii_version: 0,
  vehicle_types: [],
  surcharges: [
    { id: "runflat", version: 1, name: "RunFlat", state: "active", percent: "20" },
    { id: "low", version: 1, name: "Low", state: "active", percent: "15" },
  ],
  works,
  posts: [],
  currency: "THB",
  minor_units: 2,
  prices: [
    { work_id: "complex", vehicle_type_id: "car", radius: "16", location_id: null, price: "1000", currency: "THB" },
    { work_id: "complex", vehicle_type_id: "car", radius: "17", location_id: null, price: "1200", currency: "THB" },
    { work_id: "complex", vehicle_type_id: "car", radius: "16", location_id: "patong", price: "1300", currency: "THB" },
    { work_id: "balance", vehicle_type_id: "car", radius: "16", location_id: null, price: "100", currency: "THB" },
    { work_id: "balance", vehicle_type_id: "car", radius: "17", location_id: null, price: "120", currency: "THB" },
    { work_id: "valve", vehicle_type_id: "car", radius: null, location_id: null, price: "30", currency: "THB" },
  ],
};

const car = (change: Partial<Chosen> = {}): Chosen => ({ ...NOTHING, vehicleType: "car", radius: "16", ...change });
const priced = (chosen: Chosen, place = "phuket") =>
  takenLines(works, chosen).map(({ line, quantity }) => [line.key, priceOf(catalog, place, chosen, line, quantity)]);

describe("the price of the tyre fitting", () => {
  it("is counted as on the server", () => {
    for (const e of examples) expect(linePrice(e.base, e.percents, e.quantity, e.minor_units), JSON.stringify(e)).toBe(e.price);
    expect(sum(["100.1", "0.25", "30"], 2)).toBe("130.35");
    expect(sum(["100", "30"], 0)).toBe("130");
    expect(sum([], 2)).toBe("0");
  });

  it("is taken of the location, then of the company", () => {
    expect(tablePrice(catalog.prices, "patong", complex, "car", "16")).toBe("1300");
    expect(tablePrice(catalog.prices, "patong", complex, "car", "17")).toBe("1200");
    expect(tablePrice(catalog.prices, "phuket", complex, "car", "15")).toBeNull();
    expect(tablePrice(catalog.prices, "phuket", valve, "car", null)).toBe("30");
    expect(tablePrice(null, "phuket", valve, "car", null)).toBeNull();
  });

  it("adds the percents of the special tyres where they make the work dearer", () => {
    const chosen = car({ surcharges: ["runflat", "low"], lines: { complex: 1, balance: 4, valve: 4 } });
    expect(priced(chosen)).toEqual([
      ["complex", "1350"],
      ["balance", "540"],
      ["valve", "120"],
    ]);
  });
});

describe("wheels of two radii", () => {
  const four = car({ lines: { complex: 1, balance: 4, valve: 2 } });

  it("divide a work by the wheel, not a complex", () => {
    const two = withWheels(works, four, { rear: "17" });
    expect(two.lines).toEqual({ complex: 1, "balance/16": 2, "balance/17": 2, valve: 2 });
    expect(priced(two)).toEqual([
      ["complex", "1200"],
      ["balance/16", "200"],
      ["balance/17", "240"],
      ["valve", "60"],
    ]);
    expect(withWheels(works, two, { rear: null }).lines).toEqual(four.lines);
    // Another radius of the same wheels keeps what was put for them.
    expect(withWheels(works, { ...two, lines: { "balance/16": 1, "balance/17": 2 } }, { rear: "18" }).lines).toEqual({
      "balance/16": 1,
      "balance/18": 2,
    });
  });

  it("the same radius twice is one radius", () => {
    expect(linesOf(balance, { radius: "16", rear: "16" }).map((l) => l.key)).toEqual(["balance"]);
  });

  it("are read from a visit and sent back the same", () => {
    const job = { id: "", name: "", unit_price: null, price: null, manual_price: false, currency: "THB", state: "planned" as const, executors: [] };
    const chosen = chosenOf({
      vehicle_type_id: "car",
      radius: "16",
      rear_radius: "17",
      surcharges: [{ id: "low", name: "Low", percent: "15" }],
      jobs: [
        { ...job, work_id: "complex", kind: "complex", radius: "17", quantity: 1 },
        { ...job, work_id: "balance", kind: "wheel", radius: "16", quantity: 2 },
        { ...job, work_id: "balance", kind: "wheel", radius: "17", quantity: 2 },
        { ...job, work_id: "valve", kind: "wheel", radius: null, quantity: 1 },
      ],
    });
    expect(compositionBody(works, chosen)).toEqual({
      vehicle_type_id: "car",
      radius: "16",
      rear_radius: "17",
      surcharge_ids: ["low"],
      works: [
        { work_id: "complex", radius: null, quantity: 1 },
        { work_id: "balance", radius: "16", quantity: 2 },
        { work_id: "balance", radius: "17", quantity: 2 },
        { work_id: "valve", radius: null, quantity: 1 },
      ],
    });
  });
});
