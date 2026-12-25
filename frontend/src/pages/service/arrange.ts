import type { DueRule } from "../../api/types";

/** The rules the window offers for the vehicle of the pressed row: that one first, then the rest
 * of the vehicle that no open service has yet. */
export function rulesOf(due: DueRule[], pressed: DueRule): DueRule[] {
  return [
    pressed,
    ...due.filter((r) => r.id !== pressed.id && r.vehicle_card_id === pressed.vehicle_card_id && !r.arranged),
  ];
}

/** Chosen when the window opens: the pressed rule and what is required already; what is only
 * soon is left to the employee — PROPOSAL (agent). */
export function chosenFirst(rules: DueRule[], pressed: DueRule): string[] {
  return rules.filter((r) => r.id === pressed.id || r.status.state === "required").map((r) => r.id);
}

/** The open operations of the vehicle the works may be added to. */
export function targetsOf(rule: DueRule) {
  return (rule.operations ?? []).filter((op) => op.takes_more);
}

/** The work of the catalog for a rule: the chosen one, or the first that fits it. */
export function workOf(rule: DueRule, picked: Record<string, string>): string | null {
  const works = rule.works ?? [];
  return (works.find((w) => w.id === picked[rule.id]) ?? works[0])?.id ?? null;
}

/** What is sent for the chosen rules. An operation that exists takes only works, so a rule
 * without one is left out of it. */
export function itemsOf(rules: DueRule[], chosen: string[], picked: Record<string, string>, existing: boolean) {
  return rules
    .filter((r) => chosen.includes(r.id))
    .map((r) => ({ rule_id: r.id, work_id: workOf(r, picked) }))
    .filter((item) => !existing || item.work_id !== null);
}
