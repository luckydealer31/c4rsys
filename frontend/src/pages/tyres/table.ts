import type { TyreCatalog, TyreWork } from "../../api/types";

/** The table of prices of one work as it is written on the screen. */

export function cellKey(vehicleType: string, radius: string | null): string {
  return `${vehicleType}/${radius ?? ""}`;
}

/** The lines of the table and the prices in it: `own` — of the place that is open, `common` — of
 * the company, under those of a location. A radius taken off the list stays while it has a price. */
export function tableOf(
  catalog: Pick<TyreCatalog, "radii" | "prices">,
  work: Pick<TyreWork, "id" | "by_radius">,
  placeId: string | null,
): { rows: (string | null)[]; own: Map<string, string>; common: Map<string, string> } {
  const cells = (catalog.prices ?? []).filter((p) => p.work_id === work.id && (p.radius !== null) === work.by_radius);
  const of = (place: string | null) =>
    new Map(cells.filter((p) => p.location_id === place).map((p) => [cellKey(p.vehicle_type_id, p.radius), p.price]));
  const used = cells.map((p) => p.radius).filter((r): r is string => r !== null);
  const rows = work.by_radius ? [...new Set([...catalog.radii, ...used])].sort((a, b) => Number(a) - Number(b)) : [null];
  return { rows, own: of(placeId), common: of(null) };
}

/** What was typed and differs from what stands in the table, with what stood there: the server
 * does not write over a price changed meanwhile. */
export function changedCells(
  typed: Record<string, string>,
  own: Map<string, string>,
): { vehicle_type_id: string; radius: string | null; price: string | null; was: string | null }[] {
  return Object.entries(typed).flatMap(([key, text]) => {
    const price = text.trim().replace(/\s/g, "").replace(",", ".") || null;
    const was = own.get(key) ?? null;
    if (price === was || (price !== null && was !== null && Number(price) === Number(was))) return [];
    const [vehicleType = "", radius = ""] = key.split("/");
    return [{ vehicle_type_id: vehicleType, radius: radius || null, price, was }];
  });
}
