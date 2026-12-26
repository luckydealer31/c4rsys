import { describe, expect, it } from "vitest";
import type { TFunction } from "i18next";

import { cardFits, secondLine } from "./Board";
import { minutesBetween, spell } from "./spell";

const t = ((key: string, o: { count: number }) => `${o.count} ${key.split(/[._]/).pop()}`) as unknown as TFunction;

describe("spell", () => {
  it("says one unit", () => {
    expect(spell(0, t)).toBe("0 minutes");
    expect(spell(59.9, t)).toBe("59 minutes");
    expect(spell(60, t)).toBe("1 hours");
    expect(spell(20 * 60 + 50, t)).toBe("20 hours");
    expect(spell(47 * 60 + 59, t)).toBe("47 hours");
    expect(spell(48 * 60, t)).toBe("2 days");
    expect(spell(-5, t)).toBe("0 minutes");
  });
  it("counts between moments of different zones", () => {
    expect(minutesBetween("2026-12-26T10:00:00+07:00", "2026-12-26T04:30:00Z")).toBe(90);
  });
});

describe("cards of a board", () => {
  it("does not write the plate twice", () => {
    expect(secondLine("Toyota Vios AB 12", "AB 12", "Ivan")).toBe("Ivan");
    expect(secondLine("Toyota Vios", "AB 12", null)).toBe("AB 12");
  });
  it("finds by every word", () => {
    expect(cardFits("vios ivan", ["Toyota Vios", null, "Ivan Petrov"])).toBe(true);
    expect(cardFits("vios anna", ["Toyota Vios", "Ivan Petrov"])).toBe(false);
    expect(cardFits("", [])).toBe(true);
    expect(cardFits("AB12", ["AB-12"])).toBe(true);
  });
});
