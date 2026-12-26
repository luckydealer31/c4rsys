import { describe, expect, it } from "vitest";

import type { ServiceWait } from "../../api/types";
import { chosenWaits, sameWaits, waitsShown } from "./waitRules";

const wait = (kind: ServiceWait["kind"], comment = ""): ServiceWait => ({ kind, comment, since: "2026-12-26T03:00:00Z" });

describe("what the service of a vehicle waits for", () => {
  it("says once that the client's answer is waited for", () => {
    const kinds = (waits: ServiceWait[], awaiting_client: boolean) => waitsShown({ waits, awaiting_client }).map((w) => w.kind);
    expect(kinds([], false)).toEqual([]);
    expect(kinds([], true)).toEqual(["client"]);
    expect(kinds([wait("client", "позвонить")], true)).toEqual(["client"]);
    // Between the marks of an employee it takes its own place.
    expect(kinds([wait("parts"), wait("contractor")], true)).toEqual(["parts", "client", "contractor"]);
    expect(waitsShown({ waits: [wait("client", "позвонить")], awaiting_client: true })[0]?.comment).toBe("позвонить");
  });

  it("sends the chosen ones, an empty comment included", () => {
    expect(chosenWaits({})).toEqual([]);
    expect(chosenWaits({ contractor: "", parts: " ремень " })).toEqual([
      { kind: "parts", comment: "ремень" },
      { kind: "contractor", comment: "" },
    ]);
  });

  it("knows that nothing is changed", () => {
    expect(sameWaits([wait("parts", "ремень")], chosenWaits({ parts: "ремень " }))).toBe(true);
    expect(sameWaits([wait("parts", "ремень")], chosenWaits({ parts: "" }))).toBe(false);
    expect(sameWaits([wait("parts")], chosenWaits({ client: "" }))).toBe(false);
    expect(sameWaits([wait("parts")], [])).toBe(false);
  });
});
