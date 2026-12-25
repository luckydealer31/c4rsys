import { describe, expect, it } from "vitest";

import type { ServiceJob, ServiceOperation } from "../../api/types";
import { boardColumns, daysIn, executorsOf, isOverdue, progressOf, worksSum } from "./board";

const NOW = new Date("2026-12-23T12:00:00Z");

function op(values: Partial<ServiceOperation>): ServiceOperation {
  return {
    number: 1,
    state: "planned",
    is_internal: false,
    planned_start: null,
    planned_end: null,
    accepted_at: null,
    finished_at: null,
    jobs: [],
    ...values,
  } as ServiceOperation;
}

function job(values: Partial<ServiceJob>): ServiceJob {
  return { state: "planned", price: null, currency: "THB", executor_name: null, contractor_name: null, ...values } as ServiceJob;
}

describe("the board of the service", () => {
  it("has a column for each open state and the done works, and no cancelled operations", () => {
    const columns = boardColumns([
      op({ number: 1, state: "cancelled" }),
      op({ number: 2, state: "terminated" }),
      op({ number: 3, state: "works_done" }),
      op({ number: 4, state: "accepted" }),
    ]);
    expect(columns.map((c) => [c.state, c.operations.map((o) => o.number)])).toEqual([
      ["planned", []],
      ["accepted", [4]],
      ["in_progress", []],
      ["works_done", [3]],
    ]);
  });

  it("puts the nearest first and those without a time last; the done from the last one", () => {
    const columns = boardColumns([
      op({ number: 1 }),
      op({ number: 2, planned_start: "2026-12-25T03:00:00Z" }),
      op({ number: 3, planned_start: "2026-12-24T03:00:00Z" }),
      op({ number: 4, state: "works_done", finished_at: "2026-12-20T03:00:00Z" }),
      op({ number: 5, state: "works_done", finished_at: "2026-12-22T03:00:00Z" }),
    ]);
    expect(columns[0]?.operations.map((o) => o.number)).toEqual([3, 2, 1]);
    expect(columns[3]?.operations.map((o) => o.number)).toEqual([5, 4]);
  });

  it("is overdue after the planned end until the works are done", () => {
    const planned_end = "2026-12-23T11:59:00Z";
    expect(isOverdue(op({ state: "in_progress", planned_end }), NOW)).toBe(true);
    expect(isOverdue(op({ state: "works_done", planned_end }), NOW)).toBe(false);
    expect(isOverdue(op({ state: "in_progress" }), NOW)).toBe(false);
    expect(isOverdue(op({ planned_end: "2026-12-23T12:01:00Z" }), NOW)).toBe(false);
  });

  it("counts whole days in the service only while the vehicle is there", () => {
    const accepted_at = "2026-12-20T13:00:00Z";
    expect(daysIn(op({ state: "accepted", accepted_at }), NOW)).toBe(2);
    expect(daysIn(op({ state: "works_done", accepted_at }), NOW)).toBe(0);
    expect(daysIn(op({ state: "planned" }), NOW)).toBe(0);
  });

  it("does not count cancelled works and names each executor once", () => {
    const item = op({
      jobs: [
        job({ state: "done", executor_name: "Иван" }),
        job({ state: "in_progress", executor_name: "Иван" }),
        job({ contractor_name: "Малярка" }),
        job({ state: "cancelled", executor_name: "Пётр" }),
      ],
    });
    expect(progressOf(item)).toEqual({ done: 1, total: 3 });
    expect(executorsOf(item)).toEqual(["Иван", "Малярка"]);
  });

  it("tells an unknown price from zero and has no sum for an internal order", () => {
    const jobs = [job({ price: "0.1" }), job({ price: "0.2" }), job({ price: "900", state: "cancelled" })];
    expect(worksSum(op({ jobs }))).toEqual({ amount: 0.3, currency: "THB", complete: true });
    expect(worksSum(op({ jobs: [...jobs, job({})] }))).toEqual({ amount: 0.3, currency: "THB", complete: false });
    expect(worksSum(op({ jobs: [job({ price: "0" })] }))).toEqual({ amount: 0, currency: "THB", complete: true });
    expect(worksSum(op({ jobs: [job({})] }))).toBeNull();
    expect(worksSum(op({ jobs, is_internal: true }))).toBeNull();
    expect(worksSum(op({ jobs: [job({ price: "1" }), job({ price: "1", currency: "USD" })] }))).toBeNull();
  });
});
