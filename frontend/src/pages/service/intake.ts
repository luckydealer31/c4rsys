import type { IntakeRecord, IntakeVehicle } from "../../api/types";

/** The intake of a vehicle by its plate (customer's decision of 25.12.2026): what the window
 * reckons without the page. */

/** What was typed in the search, put into the card of a new vehicle: 17 letters and digits are
 * a VIN, anything with a digit a plate, a bare word neither. An ID of the system is not a plate. */
export function typedAs(text: string): { plate: string; vin: string } {
  const value = text.trim();
  const bare = value.replace(/[\s-]/g, "").toUpperCase();
  if (/^[A-HJ-NPR-Z0-9]{17}$/.test(bare)) return { plate: "", vin: bare };
  if (/^VHL-/i.test(value) || !/\d/.test(value)) return { plate: "", vin: "" };
  return { plate: value, vin: "" };
}

/** The operation the vehicle is in the service with now: it is not accepted twice. */
export function insideNow(vehicle: IntakeVehicle): IntakeRecord | null {
  return vehicle.current.find((r) => r.state !== "planned") ?? null;
}

/** The records the vehicle may be accepted by, the nearest first, those without a time last. One
 * at an external counterparty has no location to accept in (§ 16.6.1). */
export function recordsOf(vehicle: IntakeVehicle): IntakeRecord[] {
  const time = (r: IntakeRecord) => (r.planned_start ? Date.parse(r.planned_start) : Infinity);
  return vehicle.current
    .filter((r) => r.state === "planned" && r.location_id !== null)
    .sort((a, b) => (time(a) === time(b) ? a.number - b.number : time(a) - time(b)));
}

/** Why the vehicle cannot be accepted at all: the code of the refusal the server would give. */
export function refusalOf(vehicle: IntakeVehicle): string | null {
  if (vehicle.state === "archived") return "vehicle_archived";
  if (vehicle.in_warehouse) return "vehicle_in_warehouse";
  return null;
}
