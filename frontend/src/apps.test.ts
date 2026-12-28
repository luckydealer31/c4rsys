import { describe, expect, it } from "vitest";

import { APPS, lines } from "./apps";
import { AVAILABLE_CONTEXTS } from "./contexts";
import ru from "./i18n/locales/ru.json";

// The locales have equal keys (locales.test.ts): one language is enough here.
const texts = ru.apps as Record<string, string>;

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
