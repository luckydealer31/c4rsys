import { describe, expect, it } from "vitest";

import { inOrder, savedOrder } from "./tabOrder";

const TABS = ["about", "locations", "garage", "contacts", "tags"] as const;

// «Locations» took the place of the tab «Applications» (customer's decision of 28.12.2026).
describe("a tab newer than the saved order", () => {
  it("«Locations» stands right after «About», wherever the user keeps it", () => {
    const saved = ["about", "garage", "contacts", "tags", "apps"];
    expect(inOrder(savedOrder("company", saved), TABS)).toEqual(["about", "locations", "garage", "contacts", "tags"]);
    expect(savedOrder("company", ["garage", "about"])).toEqual(["garage", "about", "locations"]);
  });
  it("is left where the user has put it", () => {
    const saved = ["garage", "locations", "about"];
    expect(savedOrder("company", saved)).toEqual(saved);
  });
  it("other sections and an order never saved stay as they are", () => {
    expect(savedOrder("finance", ["orders", "about"])).toEqual(["orders", "about"]);
    expect(savedOrder("company")).toEqual([]);
    expect(inOrder(savedOrder("company"), TABS)).toEqual([...TABS]);
  });
});
