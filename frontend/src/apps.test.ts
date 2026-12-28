import { describe, expect, it } from "vitest";

import { APPS, arranged, lines } from "./apps";
import { AVAILABLE_CONTEXTS } from "./contexts";
import ru from "./i18n/locales/ru.json";

// The locales have equal keys (locales.test.ts): one language is enough here.
const texts = ru.apps as Record<string, string>;

describe("order of the catalog", () => {
  const apps = [
    { name: "Шиномонтаж", on: false, updated: "2026-12-26" },
    { name: "Склад", on: true, updated: "2026-12-13" },
    { name: "Аренда", on: true, updated: "2026-12-26" },
  ];
  const names = (...asked: [Parameters<typeof arranged>[1], Parameters<typeof arranged>[2]]) =>
    arranged(apps, ...asked, "ru").map((app) => app.name);

  it("goes by the name, by what is on and by the last update", () => {
    expect(names("all", "name")).toEqual(["Аренда", "Склад", "Шиномонтаж"]);
    expect(names("all", "on")).toEqual(["Аренда", "Склад", "Шиномонтаж"]);
    expect(names("all", "updated")).toEqual(["Аренда", "Шиномонтаж", "Склад"]);
  });

  it("shows what is on or what is off", () => {
    expect(names("on", "updated")).toEqual(["Аренда", "Склад"]);
    expect(names("off", "name")).toEqual(["Шиномонтаж"]);
  });

  it("does not change what it was given", () => {
    arranged(apps, "all", "name", "ru");
    expect(apps[0]?.name).toBe("Шиномонтаж");
  });
});

describe("catalog of applications", () => {
  it.each(AVAILABLE_CONTEXTS)("%s is described in full", (type) => {
    for (const key of [`about_${type}`, `details_${type}`, `features_${type}`]) expect(texts[key]).toBeTruthy();
    expect(APPS[type].developer).toBeTruthy();
    for (const release of APPS[type].releases) {
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(lines(texts[`news_${type}_${release.key}`] ?? "")).not.toHaveLength(0);
    }
  });

  it.each(AVAILABLE_CONTEXTS)("the versions of %s go from the newest", (type) => {
    const dates = APPS[type].releases.map((release) => release.date);
    expect(dates).toEqual([...dates].sort().reverse());
    const versions = APPS[type].releases.map((release) => release.version);
    expect(new Set(versions).size).toBe(versions.length);
  });
});
