import type { ContextType } from "./api/types";

/** What the catalog of applications tells about each of them besides its texts (customer's
 * decision of 28.12.2026: the developer, the version and the updates, as in a store of
 * applications). The texts are translations: `apps.about_*` — the short description of the card,
 * `apps.details_*` and `apps.features_*` — of the window, `apps.news_<type>_<key>` — what a
 * version brought; the lists have an item on a line.
 *
 * The numbers of the versions begin with 1.0 in the catalog itself (PROPOSAL): there were none
 * before it. A new version goes first, with the day it was made. */
export type Release = { version: string; date: string; key: string };
export type AppInfo = { developer: string; releases: [Release, ...Release[]] };

export const APPS: Record<ContextType, AppInfo> = {
  rental: { developer: "c4rsys", releases: [{ version: "1.0", date: "2026-12-26", key: "1_0" }] },
  service: { developer: "c4rsys", releases: [{ version: "1.0", date: "2026-12-26", key: "1_0" }] },
  tyres: { developer: "c4rsys", releases: [{ version: "1.0", date: "2026-12-26", key: "1_0" }] },
  warehouse: { developer: "c4rsys", releases: [{ version: "1.0", date: "2026-12-13", key: "1_0" }] },
};

/** The items of a text written one on a line. */
export function lines(text: string): string[] {
  return text.split("\n").filter(Boolean);
}
