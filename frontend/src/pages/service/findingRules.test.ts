import { describe, expect, it } from "vitest";

import type { ServiceFinding, ServiceJob } from "../../api/types";
import { byVehicle, isOver, isUndecided, openJobs, undecidedNew } from "./findingRules";

const finding = (id: string, vehicle: string, state: ServiceFinding["state"] = "new") =>
  ({ id, vehicle_card_id: vehicle, state }) as ServiceFinding;

describe("findings", () => {
  it("waits for a decision while it is new or deferred", () => {
    const states: ServiceFinding["state"][] = ["new", "in_work", "deferred", "fixed", "closed"];
    expect(states.filter((state) => isUndecided({ state }))).toEqual(["new", "deferred"]);
    expect(states.filter((state) => isOver({ state }))).toEqual(["fixed", "closed"]);
  });

  it("counts only what nobody has looked at", () => {
    expect(undecidedNew({ findings: [finding("a", "x"), finding("b", "x", "deferred"), finding("c", "x", "fixed")] })).toBe(1);
    expect(undecidedNew({})).toBe(0);
  });

  it("offers the works that are not over", () => {
    const jobs = (["planned", "in_progress", "done", "cancelled", "terminated"] as const).map((state) => ({ id: state, state }) as ServiceJob);
    expect(openJobs({ jobs }).map((j) => j.id)).toEqual(["planned", "in_progress"]);
  });

  it("puts the findings of one vehicle together, the most urgent vehicle first", () => {
    const groups = byVehicle([finding("a", "x"), finding("b", "y"), finding("c", "x")]);
    expect(groups.map((g) => g.map((f) => f.id))).toEqual([["a", "c"], ["b"]]);
  });
});
