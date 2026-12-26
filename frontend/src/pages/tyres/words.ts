import type { TFunction } from "i18next";

import type { TyreBoard, TyreJob, TyreVisit } from "../../api/types";
import { sum } from "./price";

/** «R16», or «R18 / R19» with other wheels behind. */
export function wheels(visit: Pick<TyreVisit, "radius" | "rear_radius">): string {
  const known = [visit.radius, visit.rear_radius].filter((r, i, all): r is string => r !== null && all.indexOf(r) === i);
  return known.map((r) => `R${r}`).join(" / ");
}

/** What a work is on one line: a complex by its name, the others with the number of the wheels. */
export function jobText(job: Pick<TyreJob, "name" | "kind" | "radius" | "quantity">, two: boolean): string {
  if (job.kind === "complex") return job.name;
  return `${job.name}${two && job.radius ? ` R${job.radius}` : ""} × ${job.quantity}`;
}

export function hasTwo(visit: Pick<TyreVisit, "radius" | "rear_radius">): boolean {
  return visit.radius !== null && visit.rear_radius !== null && visit.radius !== visit.rear_radius;
}

export function worksText(visit: TyreVisit): string {
  return visit.jobs.map((job) => jobText(job, hasTwo(visit))).join(", ");
}

/** «Car · R16 · RunFlat» */
export function sizeText(visit: TyreVisit): string {
  return [visit.vehicle_type_name, wheels(visit), ...visit.surcharges.map((s) => s.name)].filter(Boolean).join(" · ");
}

/** The amount of the works, with a mark that some of them have no price yet. */
export function totalText(visit: Pick<TyreVisit, "totals" | "price_missing">, t: TFunction): string {
  const parts = Object.entries(visit.totals).map(([currency, amount]) => `${amount} ${currency}`);
  if (parts.length === 0) return visit.price_missing ? t("tyres.price_missing") : "";
  return visit.price_missing ? t("tyres.total_partial", { total: parts.join(" + ") }) : parts.join(" + ");
}

/** The amount of one currency of what is chosen. */
export function amountText(prices: (string | null)[], currency: string | null, minor: number, t: TFunction): string {
  const known = prices.filter((p): p is string => p !== null);
  if (known.length === 0) return prices.length ? t("tyres.price_missing") : "";
  const total = `${sum(known, minor)} ${currency ?? ""}`.trim();
  return known.length < prices.length ? t("tyres.total_partial", { total }) : total;
}

/** How long ago, in minutes: the clock of the server is taken, not of the device. */
export function minutesSince(moment: string | null, now: string): number {
  return moment ? Math.max(0, Math.floor((Date.parse(now) - Date.parse(moment)) / 60_000)) : 0;
}

export function lasting(minutes: number, t: TFunction): string {
  return minutes < 60
    ? t("tyres.minutes", { count: minutes })
    : t("tyres.hours_minutes", { hours: Math.floor(minutes / 60), minutes: String(minutes % 60).padStart(2, "0") });
}

/** The free posts of the location. */
export function freePosts(board: Pick<TyreBoard, "posts">): TyreBoard["posts"] {
  return board.posts.filter((post) => post.visit === null);
}

/** Whether a visit passes the search of the section: every word is met somewhere in it. */
export function visitFits(visit: TyreVisit, q: string): boolean {
  const text = [
    String(visit.number),
    String(visit.order_number),
    visit.vehicle_name,
    visit.plate,
    visit.plate.replace(/[\s-]/g, ""),
    visit.client?.name,
    visit.client?.phone,
    visit.post_name,
    worksText(visit),
    sizeText(visit),
    ...visit.jobs.flatMap((job) => job.executors.map((e) => e.name)),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}
