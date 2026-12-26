import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { ApiError } from "../../api/client";
import type { DueRule, MaintenanceGroup, ReadyRules, Vehicle } from "../../api/types";
import { choicesByModel, conflictsOf, draftOf, dueByVehicle, dueState, intervalText, isReady, linkBody, linkOf, ownRulesOf, readyChoice, ruleBody, vehicleText } from "./groups";

const t = ((key: string, options?: Record<string, unknown>) => (options ? `${key}(${Object.values(options).join()})` : key)) as unknown as TFunction;

const vehicle = (id: string, model: string, more: Partial<Vehicle> = {}, plate = "") =>
  ({
    id,
    name: id,
    state: "active",
    relation: "own",
    characteristics: { make_name: model ? "Honda" : "", model_name: model, plate },
    ...more,
  }) as unknown as Vehicle;

const group = (id: string, ...vehicles: string[]) => ({ id, name: id.toUpperCase(), vehicle_ids: vehicles }) as unknown as MaintenanceGroup;

describe("maintenance groups", () => {
  it("says the interval by days, by distance or by both", () => {
    expect(intervalText({ interval_days: 90, interval_distance: null }, "km", t)).toBe("service.every(service.days(90))");
    expect(intervalText({ interval_days: 90, interval_distance: 3000 }, "km", t)).toBe("service.every(service.days(90) service.or 3000 km)");
  });

  it("keeps the link of a rule to its work", () => {
    for (const rule of [
      { system_work: "engine_oil", work_id: null },
      { system_work: null, work_id: "a:b" },
      { system_work: null, work_id: null },
    ]) {
      expect(linkBody(linkOf(rule))).toEqual(rule);
    }
  });

  it("is ready with a name and a whole interval", () => {
    const draft = { ...draftOf(null, 0), name: "Oil" };
    expect(isReady(draft)).toBe(false);
    expect(isReady({ ...draft, interval_days: "90" })).toBe(true);
    expect(isReady({ ...draft, interval_distance: "3000", remind_days: "x" })).toBe(false);
    expect(isReady({ ...draft, interval_days: "0" })).toBe(false);
    expect(isReady({ ...draft, name: " ", interval_days: "90" })).toBe(false);
    expect(ruleBody({ ...draft, interval_days: " 90 " })).toEqual({
      name: "Oil",
      system_work: null,
      work_id: null,
      interval_days: "90",
      interval_distance: null,
      remind_days: null,
      remind_distance: null,
    });
  });

  it("offers the vehicles by their models", () => {
    const fleet = [
      vehicle("nameless", ""),
      vehicle("pcx", "PCX"),
      vehicle("click1", "Click 125"),
      vehicle("click2", "click-125", {}, "AB 12"),
      vehicle("click3", "Click 125"),
      vehicle("sold", "Click 125", { state: "archived" }),
      vehicle("client", "Click 125", { relation: "client" }),
    ];
    const groups = [group("mine", "click3"), group("other", "click1")];
    const found = choicesByModel(fleet, groups, "mine", "");
    expect(found.map((m) => [m.name, m.vehicles.map((v) => [v.id, v.group])])).toEqual([
      ["Honda Click 125", [["click1", "OTHER"], ["click2", ""]]],
      ["Honda PCX", [["pcx", ""]]],
      ["", [["nameless", ""]]],
    ]);
    // The model the group has already comes before a more numerous one.
    const models = choicesByModel([...fleet, vehicle("pcx2", "PCX")], [group("mine", "pcx")], "mine", "").map((m) => m.name);
    expect(models).toEqual(["Honda PCX", "Honda Click 125", ""]);
    expect(choicesByModel(fleet, groups, "mine", " ab 1").flatMap((m) => m.vehicles.map((v) => v.id))).toEqual(["click2"]);
    expect(choicesByModel(fleet, groups, "mine", "honda")).toHaveLength(2);
  });

  it("writes the plate once", () => {
    expect(vehicleText({ name: "Click", plate: "AB 12" })).toBe("Click · AB 12");
    expect(vehicleText({ name: "Click AB 12", plate: "AB 12" })).toBe("Click AB 12");
    expect(vehicleText({ name: "Click", plate: "" })).toBe("Click");
  });

  it("lists the vehicles with own rules", () => {
    const conflicts = [
      { vehicle_id: "1", vehicle: "Click", rule: "Oil" },
      { vehicle_id: "2", vehicle: "Click", rule: "Oil" },
      { vehicle_id: "1", vehicle: "Click", rule: "Brakes" },
    ];
    const error = (code: string) => new ApiError(422, { code, params: { conflicts } } as never);
    expect(ownRulesOf(error("MAINTENANCE_GROUP_OWN_RULES"))).toEqual([
      { name: "Click", rules: ["Oil", "Brakes"] },
      { name: "Click", rules: ["Oil"] },
    ]);
    expect(ownRulesOf(error("OTHER"))).toEqual([]);
    expect(ownRulesOf(null)).toEqual([]);
    expect(conflictsOf(error("MAINTENANCE_COPY_CONFLICTS"))).toEqual(conflicts);
    expect(conflictsOf(error("OTHER"))).toEqual([]);
  });

  it("gathers what is due by the vehicles, the required first", () => {
    const rule = (id: string, vehicle: string, state: string) => ({ id, vehicle_card_id: vehicle, status: { state } }) as DueRule;
    const due = dueByVehicle([rule("oil", "a", "required"), rule("belt", "b", "soon"), rule("fluid", "a", "soon")]);
    expect([...due.keys()]).toEqual(["a", "b"]);
    expect(due.get("a")?.map((r) => r.id)).toEqual(["oil", "fluid"]);
    expect(dueState(due.get("a") ?? [])).toBe("required");
    expect(dueState(due.get("b") ?? [])).toBe("soon");
  });

  it("offers ready rules of the same model to a vehicle without rules", () => {
    const row = (id: string, same: boolean) => ({ id, name: id, same_model: same });
    const ready = (groups: unknown[], vehicles: unknown[]) => ({ groups, vehicles }) as ReadyRules;
    const both = ready([row("g1", false), row("g2", true)], [row("v1", true)]);
    expect(readyChoice(both, true)).toBe("group:g2");
    expect(readyChoice(both, false)).toBe("");
    expect(readyChoice(ready([row("g1", false)], [row("v1", true)]), true)).toBe("vehicle:v1");
    expect(readyChoice(ready([row("g1", false)], [row("v1", false)]), true)).toBe("");
    expect(readyChoice(undefined, true)).toBe("");
  });
});
