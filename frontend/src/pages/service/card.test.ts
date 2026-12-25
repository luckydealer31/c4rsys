import { describe, expect, it } from "vitest";

import type { ServiceJob, ServiceOperation } from "../../api/types";
import { nextStep, notBefore } from "./card";

const op = (values: Partial<ServiceOperation>): ServiceOperation =>
  ({ state: "accepted", order_state: "open", location_id: "l", jobs: [], ...values }) as ServiceOperation;
const job = (id: string, state: ServiceJob["state"], more: Partial<ServiceJob> = {}): ServiceJob =>
  ({ id, state, editing_since: null, awaiting_client: false, ...more }) as ServiceJob;
const step = (values: Partial<ServiceOperation>) => {
  const next = nextStep(op(values));
  return next && ("job" in next ? `${next.kind} ${next.job.id}` : next.kind);
};

describe("the next step of a service operation", () => {
  it("goes from the acceptance through the works to the order", () => {
    expect(step({ state: "planned", jobs: [job("a", "planned")] })).toBe("accept");
    expect(step({})).toBe("add_job");
    expect(step({ jobs: [job("a", "planned"), job("b", "planned")] })).toBe("start a");
    expect(step({ state: "in_progress", jobs: [job("a", "planned"), job("b", "in_progress")] })).toBe("complete b");
    expect(step({ state: "in_progress", jobs: [job("a", "done"), job("b", "cancelled"), job("c", "terminated")] })).toBe("finish");
    expect(step({ state: "works_done", jobs: [job("a", "done")] })).toBe("settle");
  });

  it("is nothing when nothing is left to do", () => {
    expect(step({ state: "works_done", order_state: "closed" })).toBeNull();
    expect(step({ state: "terminated", order_state: "cancelled" })).toBeNull();
    expect(step({ state: "cancelled" })).toBeNull();
    // What was done in a terminated service is still paid.
    expect(step({ state: "terminated" })).toBe("settle");
  });

  it("passes over a work that waits for the client while another can be done", () => {
    const waiting = job("a", "planned", { awaiting_client: true });
    expect(step({ jobs: [waiting, job("b", "planned")] })).toBe("start b");
    expect(step({ jobs: [waiting, job("b", "done")] })).toBe("awaiting_client a");
  });

  it("asks to close a work opened for editing before the service is finished", () => {
    expect(step({ state: "in_progress", jobs: [job("a", "done", { editing_since: "2026-12-25T03:00:00Z" })] })).toBe("close_editing a");
  });

  it("has no acceptance at a contractor, and nothing to finish before a start", () => {
    expect(step({ state: "planned", location_id: null, jobs: [job("a", "planned")] })).toBe("start a");
    expect(step({ state: "planned", location_id: null, jobs: [job("a", "cancelled")] })).toBe("add_job");
  });
});

describe("a moment entered without seconds", () => {
  const accepted = "2026-12-25T05:33:45.120000+00:00";
  it("is not before its bound in the same minute", () => {
    expect(notBefore("2026-12-25T05:33:00.000Z", accepted)).toBe(accepted);
  });
  it("is left as entered otherwise", () => {
    expect(notBefore("2026-12-25T05:34:00.000Z", accepted)).toBe("2026-12-25T05:34:00.000Z");
    // Really earlier: the server says so.
    expect(notBefore("2026-12-25T05:32:00.000Z", accepted)).toBe("2026-12-25T05:32:00.000Z");
    expect(notBefore("2026-12-25T05:33:00.000Z", null)).toBe("2026-12-25T05:33:00.000Z");
  });
});
