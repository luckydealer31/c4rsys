import type { ServiceOperation } from "../../api/types";

/** The columns of the board, in the order a vehicle goes through them (§ 16.4.8). A cancelled or
 * terminated operation is not on the board: it is in the list with the finished ones. */
export const BOARD_STATES = ["planned", "accepted", "in_progress", "works_done"] as const;
export type BoardState = (typeof BOARD_STATES)[number];

const DAY = 24 * 60 * 60 * 1000;

/** What comes first in a column: the planned by their start, those in the service by the time
 * they are promised for, the finished from the last one. Without a time — at the end. */
export function boardColumns(items: ServiceOperation[]): { state: BoardState; operations: ServiceOperation[] }[] {
  const at = (value: string | null) => (value ? Date.parse(value) : Number.POSITIVE_INFINITY);
  const order: Record<BoardState, (a: ServiceOperation, b: ServiceOperation) => number> = {
    planned: (a, b) => compare(at(a.planned_start), at(b.planned_start)),
    accepted: (a, b) => compare(at(a.planned_end), at(b.planned_end)),
    in_progress: (a, b) => compare(at(a.planned_end), at(b.planned_end)),
    works_done: (a, b) => compare(-at(a.finished_at), -at(b.finished_at)),
  };
  return BOARD_STATES.map((state) => ({
    state,
    operations: items.filter((op) => op.state === state).sort((a, b) => order[state](a, b) || a.number - b.number),
  }));
}

function compare(a: number, b: number): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

/** The planned end has passed and the works are not finished — the same rule as the warning of
 * an overdue operation has. */
export function isOverdue(op: ServiceOperation, now: Date): boolean {
  return op.state !== "works_done" && op.planned_end !== null && Date.parse(op.planned_end) < now.getTime();
}

/** Whole days since the vehicle was accepted, while it is in the service. */
export function daysIn(op: ServiceOperation, now: Date): number {
  if (!op.accepted_at || (op.state !== "accepted" && op.state !== "in_progress")) return 0;
  return Math.max(0, Math.floor((now.getTime() - Date.parse(op.accepted_at)) / DAY));
}

/** The done works of those that were not cancelled. */
export function progressOf(op: ServiceOperation): { done: number; total: number } {
  const jobs = op.jobs.filter((job) => job.state !== "cancelled");
  return { done: jobs.filter((job) => job.state === "done").length, total: jobs.length };
}

/** Who works on the vehicle: the employees and the contractors of its works, each once. */
export function executorsOf(op: ServiceOperation): string[] {
  const names = op.jobs
    .filter((job) => job.state !== "cancelled")
    .map((job) => job.executor_name ?? job.contractor_name)
    .filter((name): name is string => Boolean(name));
  return [...new Set(names)];
}

/** The price of the works for the client, without the parts: what of them is consumed is known
 * only when a work is done. An internal order has no selling price (§ 16.6.5); an unknown price
 * is not zero (§ 16.1.4), so the sum says whether it is complete. */
export function worksSum(op: ServiceOperation): { amount: number; currency: string; complete: boolean } | null {
  if (op.is_internal) return null;
  const jobs = op.jobs.filter((job) => job.state !== "cancelled");
  const priced = jobs.filter((job) => job.price !== null);
  const currency = priced[0]?.currency;
  // Several currencies are not added together.
  if (!currency || priced.some((job) => job.currency !== currency)) return null;
  // Counted in ten-thousandths, the precision the server keeps: 0.1 + 0.2 is 0.3.
  const amount = priced.reduce((sum, job) => sum + Math.round(Number(job.price) * 10000), 0) / 10000;
  return { amount, currency, complete: priced.length === jobs.length };
}
