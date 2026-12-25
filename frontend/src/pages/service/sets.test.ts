import { describe, expect, it } from "vitest";

import type { ServiceWork, ServiceWorkSet } from "../../api/types";
import { groupWorks, NOTHING_CHOSEN, offered, toggleSet, toggleWork } from "./sets";

const set = (id: string, works: string[], archived: string[] = []) =>
  ({
    id,
    lines: [...works, ...archived].map((w) => ({ work_id: w, work_state: archived.includes(w) ? "archived" : "active", parts: [] })),
  }) as unknown as ServiceWorkSet;

const first = set("first", ["oil", "filter"], ["old"]);
const second = set("second", ["oil", "wash"]);
const sets = [first, second];

describe("sets of works", () => {
  it("chooses the works of a set, without the archived ones", () => {
    expect(toggleSet(NOTHING_CHOSEN, sets, first)).toEqual({ works: ["oil", "filter"], sets: ["first"] });
    expect(toggleSet({ works: ["filter"], sets: [] }, sets, first).works).toEqual(["filter", "oil"]);
  });

  it("takes the works back, except those of another chosen set", () => {
    const both = toggleSet(toggleSet(NOTHING_CHOSEN, sets, first), sets, second);
    expect(both).toEqual({ works: ["oil", "filter", "wash"], sets: ["first", "second"] });
    expect(toggleSet(both, sets, first)).toEqual({ works: ["oil", "wash"], sets: ["second"] });
  });

  it("forgets a set when none of its works is left", () => {
    const chosen = toggleSet(NOTHING_CHOSEN, sets, first);
    const one = toggleWork(chosen, sets, "oil");
    expect(one).toEqual({ works: ["filter"], sets: ["first"] });
    expect(toggleWork(one, sets, "filter")).toEqual(NOTHING_CHOSEN);
  });

  it("puts the works under their groups, those without one last", () => {
    const work = (id: string, group_id: string | null) => ({ id, group_id }) as unknown as ServiceWork;
    const groups = [
      { id: "g1", version: 1, name: "Brakes" },
      { id: "g2", version: 1, name: "Empty" },
    ];
    const found = groupWorks([work("a", null), work("b", "g1"), work("c", "gone")], groups);
    expect(found.map((g) => [g.name, g.works.map((w) => w.id)])).toEqual([
      ["Brakes", ["b"]],
      [null, ["a", "c"]],
    ]);
  });

  it("offers not more parts than there are, one stock for all the rows", () => {
    const rows = [
      { key: "1", item_id: "oil", quantity: "4" },
      { key: "2", item_id: "oil", quantity: "4" },
      { key: "3", item_id: "filter", quantity: "1" },
    ];
    expect(offered(rows, { oil: 5.5 })).toEqual({
      "1": { give: 4, free: 5.5 },
      "2": { give: 1.5, free: 1.5 },
      "3": { give: 0, free: 0 },
    });
  });
});
