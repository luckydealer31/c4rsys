import type { ServiceJob, ServiceOperation } from "../../api/types";

/** What the service waits for now — the one step the card puts forward (customer's decision of
 * 25.12.2026). It follows from the states of § 16.4.7–16.4.8 and changes nothing by itself. */
export type NextStep =
  | { kind: "accept" | "add_job" | "finish" | "settle" }
  | { kind: "start" | "complete" | "close_editing" | "awaiting_client"; job: ServiceJob };

const ORDER_OPEN = ["preliminary", "open", "ready_to_close"];

export function nextStep(op: ServiceOperation): NextStep | null {
  const find = (state: ServiceJob["state"], also: (job: ServiceJob) => boolean = () => true) =>
    op.jobs.find((job) => job.state === state && also(job));
  if (op.state === "cancelled") return null;
  // The works are over, the order is not: what was done is paid and the order is closed there.
  if (op.state === "works_done" || op.state === "terminated") {
    return ORDER_OPEN.includes(op.order_state) ? { kind: "settle" } : null;
  }
  // § 16.2.8: the vehicle is accepted before the works of the company. A service only at a
  // contractor has no acceptance (§ 16.6.1).
  if (op.state === "planned" && op.location_id) return { kind: "accept" };
  const editing = op.jobs.find((job) => job.editing_since);
  if (editing) return { kind: "close_editing", job: editing };
  const running = find("in_progress");
  if (running) return { kind: "complete", job: running };
  const ready = find("planned", (job) => !job.awaiting_client);
  if (ready) return { kind: "start", job: ready };
  const waiting = find("planned");
  if (waiting) return { kind: "awaiting_client", job: waiting };
  // § 16.7.2: every work has its result; without a work, or before any start, there is nothing
  // to finish.
  return op.jobs.length === 0 || op.state === "planned" ? { kind: "add_job" } : { kind: "finish" };
}

/** A form shows a moment without its seconds. A work started in the very minute the vehicle was
 * accepted would be sent as started before the acceptance, and refused: in that minute the
 * moment is the bound itself. An earlier moment is left as it was entered. */
export function notBefore(moment: string, bound: string | null): string {
  if (!bound) return moment;
  const early = Date.parse(bound) - Date.parse(moment);
  return early > 0 && early < 60_000 ? bound : moment;
}
