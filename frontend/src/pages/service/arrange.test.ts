import { describe, expect, it } from "vitest";

import type { DueRule, ServiceWorkSet } from "../../api/types";
import { chosenFirst, coveredBy, itemsOf, rulesOf, setsFor, setValue, targetsOf, workOf } from "./arrange";

const rule = (id: string, state: "soon" | "required", more: Partial<DueRule> = {}) =>
  ({ id, vehicle_card_id: "car", name: id, status: { state }, works: [], arranged: false, operations: [], ...more }) as unknown as DueRule;

const oil = rule("oil", "soon", { works: [{ id: "oil-car", name: "Oil, car" }, { id: "oil-moto", name: "Oil, moto" }] });
const brakes = rule("brakes", "required");
const chain = rule("chain", "soon");

describe("a service from the list of due maintenance", () => {
  it("offers the rules of the same vehicle that are not arranged yet, the pressed one first", () => {
    const due = [brakes, rule("belt", "required", { arranged: true }), rule("other", "required", { vehicle_card_id: "bike" }), oil];
    expect(rulesOf(due, oil).map((r) => r.id)).toEqual(["oil", "brakes"]);
  });

  it("chooses the pressed rule and the required ones", () => {
    expect(chosenFirst([oil, brakes, chain], oil)).toEqual(["oil", "brakes"]);
  });

  it("takes the first fitting work until another is picked", () => {
    expect(workOf(oil, {})).toBe("oil-car");
    expect(workOf(oil, { oil: "oil-moto" })).toBe("oil-moto");
    expect(workOf(oil, { oil: "gone" })).toBe("oil-car");
    expect(workOf(chain, {})).toBeNull();
  });

  it("sends a rule without a work only to a new operation", () => {
    const all = ["oil", "brakes"];
    expect(itemsOf([oil, brakes, chain], all, {}, false)).toEqual([
      { rule_id: "oil", work_id: "oil-car", set_id: null },
      { rule_id: "brakes", work_id: null, set_id: null },
    ]);
    expect(itemsOf([oil, brakes, chain], all, {}, true)).toEqual([{ rule_id: "oil", work_id: "oil-car", set_id: null }]);
  });

  it("sends a set once for every rule it has a work for", () => {
    const fluid = rule("fluid", "required", { works: [{ id: "fluid", name: "Fluid" }] });
    const set = (id: string, works: string[], state = "active") =>
      ({ id, state, lines: works.map((work_id) => ({ work_id, work_state: "active", parts: [] })) }) as unknown as ServiceWorkSet;
    const big = set("big", ["oil-moto", "fluid", "wash"]);
    const sets = [set("other", ["wash"]), big, set("old", ["oil-car"], "archived")];
    expect(setsFor(oil, sets).map((s) => s.id)).toEqual(["big"]);
    const picked = { oil: setValue(big) };
    const rules = [oil, fluid];
    expect(coveredBy(fluid, rules, ["oil", "fluid"], picked, sets)?.id).toBe("big");
    expect(coveredBy(fluid, rules, ["fluid"], picked, sets)).toBeNull();
    expect(itemsOf(rules, ["oil", "fluid"], picked, true, sets)).toEqual([
      { rule_id: "oil", work_id: null, set_id: "big" },
      { rule_id: "fluid", work_id: null, set_id: "big" },
    ]);
  });

  it("offers only the operations that take more works", () => {
    const operations = [{ id: "own", takes_more: true }, { id: "of-client", takes_more: false }] as DueRule["operations"];
    expect(targetsOf(rule("x", "soon", { operations })).map((op) => op.id)).toEqual(["own"]);
    expect(targetsOf(rule("x", "soon", { operations: undefined }))).toEqual([]);
  });
});
