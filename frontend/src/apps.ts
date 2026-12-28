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

export const APP_SHOWS = ["all", "on", "off"] as const;
export const APP_ORDERS = ["name", "on", "updated"] as const;
export type AppShow = (typeof APP_SHOWS)[number];
export type AppOrder = (typeof APP_ORDERS)[number];

/** The applications of the catalog as they are asked for (customer's decision of 28.12.2026: a
 * filter and an order — by the alphabet and others). Equal ones follow by the name. */
export function arranged<T extends { on: boolean; name: string; updated: string }>(
  apps: readonly T[],
  show: AppShow,
  order: AppOrder,
  locale: string,
): T[] {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, locale);
  return apps
    .filter((app) => show === "all" || app.on === (show === "on"))
    .sort((a, b) => {
      if (order === "on" && a.on !== b.on) return a.on ? -1 : 1;
      if (order === "updated" && a.updated !== b.updated) return a.updated < b.updated ? 1 : -1;
      return byName(a, b);
    });
}

/** The address of the page of a company's own application, or null when it is not to be shown
 * inside c4rsys. The server checks it too; a page of this very site in a frame could reach the
 * page around it, so it is looked at once more where the frame is made. */
export function framed(url: string, here: string): string | null {
  try {
    const address = new URL(url);
    return address.protocol === "https:" && address.host !== new URL(here).host ? address.href : null;
  } catch {
    return null;
  }
}

/** The items of a text written one on a line. */
export function lines(text: string): string[] {
  return text.split("\n").filter(Boolean);
}
