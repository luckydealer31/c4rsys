import type { ServiceOperation, ServiceWait } from "../../api/types";

/** What the service of a vehicle may wait for (customer's decision of 26.12.2026). */
export const WAIT_KINDS = ["parts", "client", "contractor"] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];

type Shown = Pick<ServiceWait, "kind" | "comment">;

/** The marks of an operation as a list of vehicles shows them. A work that waits for the client's
 * answer is known without a mark (§ 12.3.3): it is said once, whoever has noticed it first. */
export function waitsShown(op: Pick<ServiceOperation, "waits" | "awaiting_client">): Shown[] {
  return WAIT_KINDS.flatMap((kind): Shown[] => {
    const mark = op.waits.find((wait) => wait.kind === kind);
    if (mark) return [mark];
    return kind === "client" && op.awaiting_client ? [{ kind, comment: "" }] : [];
  });
}

/** What the window sends: the chosen kinds with their comments. */
export function chosenWaits(comments: Partial<Record<WaitKind, string>>): Shown[] {
  return WAIT_KINDS.flatMap((kind) => {
    const comment = comments[kind];
    return comment === undefined ? [] : [{ kind, comment: comment.trim() }];
  });
}

export function sameWaits(a: Shown[], b: Shown[]): boolean {
  return a.length === b.length && a.every((wait, i) => wait.kind === b[i]?.kind && wait.comment === b[i]?.comment);
}
