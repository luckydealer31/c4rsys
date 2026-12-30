import type { TyreCatalog, TyrePrice, TyreVisit, TyreWork } from "../../api/types";

/** The price of the works while they are being chosen (customer's decision of 26.12.2026). The
 * server counts the same and has the last word: backend, tyres/pricing.py; the tests of both read
 * the same examples. Money is counted in whole numbers, never in fractions of the browser. */

const SCALE = 6;

function scaled(value: string): bigint {
  const [whole = "0", part = ""] = value.trim().split(".");
  return BigInt(whole + part.padEnd(SCALE, "0").slice(0, SCALE));
}

function shown(units: bigint, minor: number): string {
  if (minor === 0) return units.toString();
  const text = units.toString().padStart(minor + 1, "0");
  const part = text.slice(-minor).replace(/0+$/, "");
  return part ? `${text.slice(0, -minor)}.${part}` : text.slice(0, -minor);
}

/** The price of one wheel or of a complex in the least units of the currency. The percents of
 * several marks are added together — PROPOSAL (agent). */
function unitMinor(base: string, percents: string[], minor: number): bigint {
  const percent = percents.reduce((sum, p) => sum + scaled(p), scaled("100"));
  const value = scaled(base) * percent; // in 10^-12 and one hundredth more
  const divider = 100n * 10n ** BigInt(2 * SCALE - minor);
  // A half goes up, as the server rounds it.
  return (value + divider / 2n) / divider;
}

export function linePrice(base: string, percents: string[], quantity: number, minor: number): string {
  return shown(unitMinor(base, percents, minor) * BigInt(quantity), minor);
}

export function sum(values: string[], minor: number): string {
  const total = values.reduce((all, value) => all + scaled(value), 0n);
  return shown(total / 10n ** BigInt(SCALE - minor), minor);
}

/** A complex is priced once; with wheels of two radii — by the larger. PROPOSAL (agent). */
export function complexRadius(radius: string | null, rear: string | null): string | null {
  const known = [radius, rear].filter((r): r is string => r !== null);
  return known.length ? known.reduce((a, b) => (Number(b) > Number(a) ? b : a)) : null;
}

/** The price of the table: of the location itself, or of the company. */
export function tablePrice(
  prices: TyrePrice[] | null,
  locationId: string,
  work: Pick<TyreWork, "id" | "by_radius">,
  vehicleType: string | null,
  radius: string | null,
): string | null {
  if (!prices || !vehicleType || (work.by_radius && !radius)) return null;
  const wanted = work.by_radius ? radius : null;
  const cells = prices.filter((p) => p.work_id === work.id && p.vehicle_type_id === vehicleType && p.radius === wanted);
  return (cells.find((p) => p.location_id === locationId) ?? cells.find((p) => p.location_id === null))?.price ?? null;
}

/** The currency of the price of the table that works for the line: a price keeps the currency
 * it was set in (customer's decision of 30.12.2026). */
export function tableCurrency(
  prices: TyrePrice[] | null,
  locationId: string,
  work: Pick<TyreWork, "id" | "by_radius">,
  vehicleType: string | null,
  radius: string | null,
): string | null {
  if (!prices || !vehicleType || (work.by_radius && !radius)) return null;
  const wanted = work.by_radius ? radius : null;
  const cells = prices.filter((p) => p.work_id === work.id && p.vehicle_type_id === vehicleType && p.radius === wanted);
  return (cells.find((p) => p.location_id === locationId) ?? cells.find((p) => p.location_id === null))?.currency ?? null;
}

/** What is chosen for a visit: the wheels, the special tyres and the works with their number. */
export type Chosen = {
  vehicleType: string | null;
  radius: string | null;
  /** Only when the rear wheels are of another radius. */
  rear: string | null;
  surcharges: string[];
  /** The works by «work» or «work/radius», as `lineKey` gives it. */
  lines: Record<string, number>;
};

export const NOTHING: Chosen = { vehicleType: null, radius: null, rear: null, surcharges: [], lines: {} };

export type Line = { key: string; work: TyreWork; radius: string | null };

/** The lines a work may have: one, or one for each radius of the wheels. */
export function linesOf(work: TyreWork, chosen: Pick<Chosen, "radius" | "rear">): Line[] {
  if (work.kind === "complex") {
    return [{ key: work.id, work, radius: work.by_radius ? complexRadius(chosen.radius, chosen.rear) : null }];
  }
  if (!work.by_radius || !chosen.rear || !chosen.radius || chosen.rear === chosen.radius) {
    return [{ key: work.id, work, radius: work.by_radius ? chosen.radius : null }];
  }
  return [chosen.radius, chosen.rear].map((radius) => ({ key: `${work.id}/${radius}`, work, radius }));
}

export function priceOf(catalog: TyreCatalog, locationId: string, chosen: Chosen, line: Line, quantity: number): string | null {
  const base = tablePrice(catalog.prices, locationId, line.work, chosen.vehicleType, line.radius);
  if (base === null) return null;
  const percents = line.work.surcharged
    ? catalog.surcharges.filter((s) => chosen.surcharges.includes(s.id)).map((s) => s.percent)
    : [];
  return linePrice(base, percents, quantity, catalog.minor_units);
}

/** The lines that are taken, with their number, in the order of the list of works. */
export function takenLines(works: TyreWork[], chosen: Chosen): { line: Line; quantity: number }[] {
  return works
    .flatMap((work) => linesOf(work, chosen))
    .map((line) => ({ line, quantity: chosen.lines[line.key] ?? 0 }))
    .filter((x) => x.quantity > 0);
}

/** A change of the wheels keeps the works: what was put for one radius is laid out on two, two on
 * the axle, and gathered back. */
export function withWheels(works: TyreWork[], chosen: Chosen, change: Partial<Pick<Chosen, "radius" | "rear">>): Chosen {
  const next = { ...chosen, ...change };
  const lines: Record<string, number> = {};
  for (const work of works) {
    const before = linesOf(work, chosen).map((l) => chosen.lines[l.key] ?? 0);
    const total = before.reduce((a, b) => a + b, 0);
    const after = linesOf(work, next);
    if (after.length === before.length) after.forEach((l, i) => (lines[l.key] = before[i] ?? 0));
    else if (after.length === 1) lines[after[0]?.key ?? work.id] = total;
    else after.forEach((l, i) => (lines[l.key] = i === 0 ? Math.ceil(total / 2) : Math.floor(total / 2)));
  }
  return { ...next, lines: Object.fromEntries(Object.entries(lines).filter(([, n]) => n > 0)) };
}

/** The visit as a choice that may be changed. */
export function chosenOf(visit: Pick<TyreVisit, "vehicle_type_id" | "radius" | "rear_radius" | "surcharges" | "jobs">): Chosen {
  const two = visit.rear_radius !== null && visit.radius !== null && visit.rear_radius !== visit.radius;
  return {
    vehicleType: visit.vehicle_type_id,
    radius: visit.radius,
    rear: visit.rear_radius,
    surcharges: visit.surcharges.map((s) => s.id),
    lines: Object.fromEntries(
      visit.jobs.map((job) => [
        job.kind === "wheel" && two && job.radius !== null ? `${job.work_id}/${job.radius}` : job.work_id,
        job.quantity,
      ]),
    ),
  };
}

/** What is sent to the server of a choice. */
export function compositionBody(works: TyreWork[], chosen: Chosen): Record<string, unknown> {
  return {
    vehicle_type_id: chosen.vehicleType,
    radius: chosen.radius,
    rear_radius: chosen.rear,
    surcharge_ids: chosen.surcharges,
    works: takenLines(works, chosen).map(({ line, quantity }) => ({
      work_id: line.work.id,
      radius: line.work.kind === "wheel" ? line.radius : null,
      quantity,
    })),
  };
}
