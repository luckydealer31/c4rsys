import { describe, expect, it } from "vitest";

import type { FitItem, FitKind, FitUsed, ServiceFit, ServiceJob, Vehicle } from "../../api/types";
import { guessKind, isAbout, modelsWithout, notWritten, rowsToTake, withUsed } from "./fit";

const KINDS: FitKind[] = [
  { code: "engine_oil", system_works: ["engine_oil"] },
  { code: "oil_filter", system_works: ["oil_filter", "engine_oil"] },
  { code: "coolant", system_works: ["coolant"] },
  { code: "brake_pads_front", system_works: ["brake_pads_front"] },
  { code: "tyre_front", system_works: ["tyre_replacement"] },
  { code: "tyre_rear", system_works: ["tyre_replacement"] },
];

const item = (id: string, name = id, active = true): FitItem => ({ item_id: id, name, unit: "piece", individual: true, active, quantity: "1" });
const used = (id: string, name: string, job = "j1", work: string | null = null): FitUsed => ({ ...item(id, name), job_id: job, system_work: work });
const job = (id: string, system_work: string | null, state: ServiceJob["state"] = "planned") => ({ id, system_work, state }) as ServiceJob;
const fit = (lines: ServiceFit["lines"], id = "f1"): ServiceFit => ({
  id,
  version: 1,
  state: "active",
  vehicle_type: "motorcycle",
  make: "Honda",
  model: "Click 125",
  year_from: null,
  year_to: null,
  engine_volume_cc: null,
  lines,
});
const line = (kind: string, ...items: FitItem[]) => ({ kind, name: "", note: "", items });

describe("fit by model", () => {
  it("offers the models of the own vehicles nothing is written about", () => {
    const vehicle = (make: string, model: string, state = "active", type = "motorcycle") =>
      ({ state, characteristics: { vehicle_type: type, make_name: make, model_name: model } }) as Vehicle;
    const cars = [
      vehicle("honda", "CLICK-125"),
      vehicle("Honda", "PCX"),
      vehicle("Yamaha", "NMAX"),
      vehicle("yamaha", "N-Max"),
      vehicle("Honda", ""),
      vehicle("Honda", "Wave", "archived"),
    ];
    expect(modelsWithout(cars, [fit([])]).map((m) => [m.model, m.count])).toEqual([
      ["NMAX", 2],
      ["PCX", 1],
    ]);
    // The archived entry and that of another type do not count.
    expect(modelsWithout(cars.slice(0, 1), [{ ...fit([]), state: "archived" }])).toHaveLength(1);
    expect(modelsWithout(cars.slice(0, 1), [{ ...fit([]), vehicle_type: "passenger_car" }])).toHaveLength(1);
  });

  it("guesses what an item is by its name, then by its only work", () => {
    const guess = (name: string, work: string | null = null) => guessKind(used("x", name, "j1", work), [used("x", name)], KINDS);
    expect(guess("Фильтр масляный HF204")).toBe("oil_filter");
    expect(guess("Масляный фильтр")).toBe("oil_filter");
    expect(guess("Масло Honda 10W-30")).toBe("engine_oil");
    expect(guess("Колодки передние")).toBe("brake_pads_front");
    expect(guess("Rear tyre 90/80")).toBe("tyre_rear");
    expect(guess("Колодки")).toBe("");
    expect(guess("HF-204", "engine_oil")).toBe("engine_oil");
    // The front one or the rear one is not known by the work.
    expect(guess("90/80-14", "tyre_replacement")).toBe("");
    const first = used("x", "HF-204", "j1", "engine_oil");
    expect(guessKind(first, [first, used("y", "ABC", "j1", "engine_oil")], KINDS)).toBe("");
  });

  it("remembers what the works were given and the model does not have", () => {
    const known = fit([line("engine_oil", item("oil"))]);
    const given = [used("oil", "Oil"), used("motul", "Motul 10W-40"), used("cap", "Крышка"), used("cap", "Крышка", "j2")];
    const fresh = notWritten([known], given);
    expect(fresh.map((u) => u.item_id)).toEqual(["motul", "cap"]);
    const lines = withUsed(known.lines, fresh, KINDS);
    expect(lines.map((l) => [l.kind, l.name, l.items.map((i) => i.item_id)])).toEqual([
      ["engine_oil", "", ["oil", "motul"]],
      ["", "Крышка", ["cap"]],
    ]);
    expect(known.lines.map((l) => l.items.length)).toEqual([1]);
  });

  it("ticks the usual item for the work it is for", () => {
    const f = fit([line("engine_oil", item("oil"), item("motul")), line("oil_filter", item("filter")), line("coolant", item("water")), line("tyre_front", item("tyre"))]);
    const jobs = [job("wash", null), job("oil", "engine_oil"), job("tyre", "tyre_replacement"), job("old", "coolant", "done")];
    const rows = rowsToTake([f], jobs, [], KINDS);
    expect(rows.map((r) => [r.item_id, r.owner, r.on])).toEqual([
      ["oil", "oil", true],
      ["motul", "oil", false],
      ["filter", "oil", false],
      ["water", "wash", false],
      ["tyre", "tyre", false],
    ]);
    // What a work has already is not offered a second time by itself, nor by a second entry.
    expect(rowsToTake([f], jobs, [used("motul", "Motul")], KINDS).some((r) => r.on)).toBe(false);
    expect(rowsToTake([f, fit(f.lines, "f2")], jobs, [], KINDS).filter((r) => r.on)).toHaveLength(1);
    expect(rowsToTake([f], [job("old", "engine_oil", "done")], [], KINDS)).toEqual([]);
    expect(rowsToTake([fit([line("engine_oil", item("gone", "gone", false))])], jobs, [], KINDS)).toEqual([]);
  });

  it("finds the lines about the works of the operation", () => {
    expect(isAbout(line("oil_filter"), [job("a", "engine_oil", "done")], KINDS)).toBe(true);
    expect(isAbout(line("oil_filter"), [job("a", "engine_oil", "cancelled")], KINDS)).toBe(false);
    expect(isAbout({ ...line(""), name: "Cap" }, [job("a", null)], KINDS)).toBe(false);
  });
});
