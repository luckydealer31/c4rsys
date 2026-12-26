import type { ServiceFinding, ServiceOperation } from "../../api/types";

/** The reason the system writes itself when the client refuses a work; any other is the words of
 * an employee. */
export const CLIENT_DECLINED = "client_declined";

/** What waits for a decision: the manager has not looked yet, or has put it off. */
export function isUndecided(finding: Pick<ServiceFinding, "state">): boolean {
  return finding.state === "new" || finding.state === "deferred";
}

/** Nothing to do any more: put right or closed. */
export function isOver(finding: Pick<ServiceFinding, "state">): boolean {
  return finding.state === "fixed" || finding.state === "closed";
}

export const URGENCIES = ["now", "soon", "watch"] as const;

export const URGENCY_BADGE: Record<ServiceFinding["urgency"], string> = { now: "badge danger", soon: "badge warn", watch: "badge" };

/** Recorded and not looked at by the manager: said before the service is finished. */
export function undecidedNew(op: Pick<ServiceOperation, "findings">): number {
  return (op.findings ?? []).filter((f) => f.state === "new").length;
}

/** The works of the operation one more finding may be put to: not done and not cancelled. */
export function openJobs(op: Pick<ServiceOperation, "jobs">) {
  return op.jobs.filter((job) => job.state === "planned" || job.state === "in_progress");
}

/** The findings of the list one after another, those of one vehicle together; a vehicle stands
 * where its most urgent finding does. */
export function byVehicle<T extends Pick<ServiceFinding, "vehicle_card_id">>(findings: T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const finding of findings) {
    const group = groups.get(finding.vehicle_card_id);
    if (group) group.push(finding);
    else groups.set(finding.vehicle_card_id, [finding]);
  }
  return [...groups.values()];
}
