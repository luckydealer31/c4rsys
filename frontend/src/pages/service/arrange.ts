import type { DueRule, ServiceWorkSet } from "../../api/types";
import { worksOfSet } from "./sets";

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

/** A set as a value of the field where a work is chosen. */
export const setValue = (set: ServiceWorkSet) => `set:${set.id}`;

const serves = (rule: DueRule, set: ServiceWorkSet) => worksOfSet(set).some((id) => rule.works?.some((w) => w.id === id));

/** The sets that may be made for a rule: those with a work that restarts its count. */
export function setsFor(rule: DueRule, sets: ServiceWorkSet[]): ServiceWorkSet[] {
  return sets.filter((set) => set.state === "active" && serves(rule, set));
}

/** The set picked for a rule instead of one work. */
export function setOf(rule: DueRule, picked: Record<string, string>, sets: ServiceWorkSet[]): ServiceWorkSet | null {
  return setsFor(rule, sets).find((set) => setValue(set) === picked[rule.id]) ?? null;
}

/** The set picked for another chosen rule that has a work for this one too. */
export function coveredBy(
  rule: DueRule,
  rules: DueRule[],
  chosen: string[],
  picked: Record<string, string>,
  sets: ServiceWorkSet[],
): ServiceWorkSet | null {
  for (const other of rules) {
    if (other.id === rule.id || !chosen.includes(other.id)) continue;
    const set = setOf(other, picked, sets);
    if (set && serves(rule, set)) return set;
  }
  return null;
}

/** What is sent for the chosen rules. An operation that exists takes only works, so a rule
 * without one is left out of it. */
export function itemsOf(
  rules: DueRule[],
  chosen: string[],
  picked: Record<string, string>,
  existing: boolean,
  sets: ServiceWorkSet[] = [],
) {
  return rules
    .filter((r) => chosen.includes(r.id))
    .map((r) => {
      const set = setOf(r, picked, sets) ?? coveredBy(r, rules, chosen, picked, sets);
      return { rule_id: r.id, work_id: set ? null : workOf(r, picked), set_id: set?.id ?? null };
    })
    .filter((item) => !existing || item.work_id !== null || item.set_id !== null);
}
