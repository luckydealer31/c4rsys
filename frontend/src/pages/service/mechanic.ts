import type { MyVehicle, MyWork } from "../../api/types";

/** Why a work is not begun yet: the vehicle is not here (§ 16.2.8), or the client has not agreed
 * (§ 12.3.3). Nothing — it may be begun. */
export function waitsFor(vehicle: Pick<MyVehicle, "state">, work: Pick<MyWork, "awaiting_client">): "vehicle" | "client" | null {
  if (work.awaiting_client) return "client";
  return vehicle.state === "planned" ? "vehicle" : null;
}

/** The odometer of the vehicle as it was read during this service: the second work on the same
 * vehicle does not make the mechanic walk to the dashboard again. An older reading is only told. */
export function knownReading(vehicle: Pick<MyVehicle, "odometer" | "accepted_at">): string {
  const { odometer, accepted_at } = vehicle;
  if (!odometer || !accepted_at || Date.parse(odometer.measured_at) < Date.parse(accepted_at)) return "";
  return String(Number(odometer.value));
}

/** The search of the section: by the vehicle, its plate, the number of the operation, the reason
 * and the works. A vehicle found by a work keeps its other works: they are done together. */
export function foundVehicles(vehicles: MyVehicle[], q: string): MyVehicle[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return vehicles;
  return vehicles.filter((v) =>
    [String(v.number), v.vehicle_name, v.plate, v.reason, ...v.jobs.map((j) => j.name)].some((word) => word.toLowerCase().includes(needle)),
  );
}

export function isLate(vehicle: Pick<MyVehicle, "planned_end">, now: Date): boolean {
  return vehicle.planned_end !== null && Date.parse(vehicle.planned_end) < now.getTime();
}
