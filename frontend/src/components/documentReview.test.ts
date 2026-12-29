import { describe, expect, it } from "vitest";

import { chosenGroups, firstDraft, toCheck, type FieldRead, type Review } from "./documentReview";

const field = (name: string, value: string, current = "", status: FieldRead["status"] = "check"): FieldRead => ({
  name,
  value,
  current,
  status,
  code: "",
});

const review: Review = {
  groups: [
    {
      name: "card",
      title: "",
      whole: false,
      chosen: true,
      fields: [
        field("vin", "BAD", "", "error"),
        field("color", "White"),
        field("year", "2022", "2021"),
        field("make", "toyota", "Toyota", "proved"),
        field("seats", "", "", "unread"),
      ],
    },
    { name: "paper", title: "", whole: true, chosen: true, fields: [field("name", "Blue book"), field("number", "", "", "unread")] },
    { name: "passport", title: "", whole: true, chosen: false, fields: [field("name", "")] },
  ],
  warnings: [],
  version: 1,
  keepable: true,
  options: {},
  notes: [], variants: [], variant: "",
};

describe("what a document offers", () => {
  it("fills in only what the card does not have", () => {
    const draft = firstDraft(review);
    expect(chosenGroups(review, draft)).toEqual({ card: { color: "White" }, paper: { name: "Blue book", number: "" } });
  });

  it("chooses nothing of a document that seems to be of another person or vehicle", () => {
    for (const code of ["person_other", "vin_other", "plate_other"]) {
      const foreign = { ...review, warnings: [{ code, value: "" }] };
      expect(chosenGroups(foreign, firstDraft(foreign))).toEqual({});
    }
    const expired = { ...review, warnings: [{ code: "document_expired", value: "" }] };
    expect(Object.keys(chosenGroups(expired, firstDraft(expired)))).toEqual(["card", "paper"]);
  });

  it("shows neither what was not read nor what the card says already", () => {
    expect(review.groups.map((g) => toCheck(g).map((f) => f.name))).toEqual([
      ["vin", "color", "year"],
      ["name", "number"],
      ["name"],
    ]);
  });

  it("writes the corrected value of what the employee chose", () => {
    const draft = firstDraft(review);
    draft.taken["card.year"] = true;
    draft.values["card.year"] = " 2023 ";
    draft.taken["card.color"] = false;
    draft.taken.paper = false;
    expect(chosenGroups(review, draft)).toEqual({ card: { year: "2023" } });
  });
});
