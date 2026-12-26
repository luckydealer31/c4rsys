import type { TFunction } from "i18next";

import type { ApiError } from "../../api/client";
import type { DueRule, MaintenanceGroup, MaintenanceRule, MaintenanceTerms, ReadyRules, Vehicle } from "../../api/types";
import { nameKey } from "./fit";

/** «every 90 days or 3000 km»; `unit` — the name of the unit of distance. */
export function intervalText(terms: Pick<MaintenanceTerms, "interval_days" | "interval_distance">, unit: string, t: TFunction): string {
  const parts = [
    terms.interval_days ? t("service.days", { count: terms.interval_days }) : "",
    terms.interval_distance ? `${terms.interval_distance} ${unit}` : "",
  ];
  return t("service.every", { interval: parts.filter(Boolean).join(` ${t("service.or")} `) });
}

/** The next date and mileage of a rule. */
export function dueText(rule: MaintenanceRule, unit: string, t: TFunction, locale: string): string {
  const parts = [];
  if (rule.status.due_on) parts.push(new Date(`${rule.status.due_on}T00:00:00`).toLocaleDateString(locale));
  if (rule.status.due_odometer) parts.push(`${Number(rule.status.due_odometer)} ${t(`vehicles.unit_${unit}`)}`);
  return parts.length ? parts.join(" · ") : t("service.due_unknown");
}

/** How a rule is written in the form of a group; the numbers are as they are typed. */
export type RuleDraft = {
  key: number;
  /** `system:<code>`, `work:<id>` or empty — only a name. */
  link: string;
  name: string;
  interval_days: string;
  interval_distance: string;
  remind_days: string;
  remind_distance: string;
};

type Known = MaintenanceTerms & Pick<MaintenanceRule, "name" | "system_work" | "work_id">;

export function linkOf(rule: Pick<Known, "system_work" | "work_id">): string {
  return rule.system_work ? `system:${rule.system_work}` : rule.work_id ? `work:${rule.work_id}` : "";
}

export function linkBody(link: string): Pick<Known, "system_work" | "work_id"> {
  const at = link.indexOf(":");
  const [kind, id] = [link.slice(0, at), link.slice(at + 1)];
  return { system_work: kind === "system" ? id : null, work_id: kind === "work" ? id : null };
}

export function draftOf(rule: Known | null, key: number): RuleDraft {
  const text = (value: number | null | undefined) => (value ? String(value) : "");
  return {
    key,
    link: rule ? linkOf(rule) : "",
    name: rule?.name ?? "",
    interval_days: text(rule?.interval_days),
    interval_distance: text(rule?.interval_distance),
    remind_days: text(rule?.remind_days),
    remind_distance: text(rule?.remind_distance),
  };
}

export function ruleBody(draft: RuleDraft): Record<string, unknown> {
  return {
    name: draft.name.trim(),
    ...linkBody(draft.link),
    interval_days: draft.interval_days.trim() || null,
    interval_distance: draft.interval_distance.trim() || null,
    remind_days: draft.remind_days.trim() || null,
    remind_distance: draft.remind_distance.trim() || null,
  };
}

const whole = (value: string) => /^\d+$/.test(value.trim()) && Number(value) > 0;

/** A name and an interval; a number, where there is one, is a whole one. */
export function isReady(draft: RuleDraft): boolean {
  const intervals = [draft.interval_days, draft.interval_distance];
  const numbers = [...intervals, draft.remind_days, draft.remind_distance];
  return Boolean(draft.name.trim()) && intervals.some(whole) && numbers.every((n) => !n.trim() || whole(n));
}

/** A vehicle as it is chosen into a group; `group` — the name of the group it is in now. */
export type Choice = { id: string; name: string; plate: string; group: string };
export type ModelChoices = { key: string; name: string; vehicles: Choice[] };

/** The vehicles that may be put into the group, by their models: those the group has already come
 * first, then the most numerous; vehicles without a model are last. `q` — by the name, the plate
 * and the model. */
export function choicesByModel(vehicles: Vehicle[], groups: MaintenanceGroup[], groupId: string, q: string): ModelChoices[] {
  const groupOf = new Map(groups.flatMap((g) => g.vehicle_ids.map((id) => [id, g] as const)));
  const wanted = q.trim().toLowerCase();
  const found = new Map<string, ModelChoices>();
  const inGroup = new Set<string>();
  for (const v of vehicles) {
    if (v.state !== "active" || (v.relation !== "own" && v.relation !== "managed")) continue;
    const group = groupOf.get(v.id);
    const { make_name: make, model_name: model, plate } = v.characteristics;
    const known = Boolean(nameKey(make) && nameKey(model));
    const key = known ? `${nameKey(make)}/${nameKey(model)}` : "";
    if (group?.id === groupId) {
      inGroup.add(key);
      continue;
    }
    const name = known ? `${make} ${model}`.trim() : "";
    if (wanted && ![v.name, plate, name].some((text) => text.toLowerCase().includes(wanted))) continue;
    const row = found.get(key) ?? { key, name, vehicles: [] };
    row.vehicles.push({ id: v.id, name: v.name, plate, group: group?.name ?? "" });
    found.set(key, row);
  }
  return [...found.values()].sort(
    (a, b) =>
      Number(!a.key) - Number(!b.key) ||
      Number(inGroup.has(b.key)) - Number(inGroup.has(a.key)) ||
      b.vehicles.length - a.vehicles.length ||
      a.name.localeCompare(b.name),
  );
}

/** «Honda Click · กข 123». */
export function vehicleText(vehicle: Pick<Choice, "name" | "plate">): string {
  return vehicle.plate && !vehicle.name.includes(vehicle.plate) ? `${vehicle.name} · ${vehicle.plate}` : vehicle.name;
}

export type OwnRule = { vehicle_id: string; vehicle: string; rule: string };

/** The vehicles with own rules of the same works, told by the server: which rules stay is chosen
 * by the employee. */
export function ownRulesOf(error: ApiError | null): { name: string; rules: string[] }[] {
  if (error?.code !== "MAINTENANCE_GROUP_OWN_RULES") return [];
  const found = new Map<string, { name: string; rules: string[] }>();
  for (const { vehicle_id: id, vehicle, rule } of (error.params as { conflicts?: OwnRule[] }).conflicts ?? []) {
    const row = found.get(id) ?? { name: vehicle, rules: [] };
    row.rules.push(rule);
    found.set(id, row);
  }
  return [...found.values()];
}

/** What is offered first to a vehicle without rules: a group of its model, else a vehicle of its
 * model; nothing of another model is offered by itself. */
export function readyChoice(ready: ReadyRules | undefined, empty: boolean): string {
  if (!ready || !empty) return "";
  const group = ready.groups.find((g) => g.same_model);
  if (group) return `group:${group.id}`;
  const vehicle = ready.vehicles.find((v) => v.same_model);
  return vehicle ? `vehicle:${vehicle.id}` : "";
}

export type Conflict = { rule: string; name: string; existing: string };

/** The rules of the other vehicle that this one has already (§ 9.1.12). */
export function conflictsOf(error: ApiError | null): Conflict[] {
  if (error?.code !== "MAINTENANCE_COPY_CONFLICTS") return [];
  return (error.params as { conflicts?: Conflict[] }).conflicts ?? [];
}

/** What is due by the vehicles, in the order the server gives it: the required comes first. */
export function dueByVehicle(due: DueRule[]): Map<string, DueRule[]> {
  const found = new Map<string, DueRule[]>();
  for (const rule of due) found.set(rule.vehicle_card_id, [...(found.get(rule.vehicle_card_id) ?? []), rule]);
  return found;
}

/** One state for a vehicle: a required work comes before one that is soon. */
export const dueState = (rules: DueRule[]) => (rules.some((r) => r.status.state === "required") ? "required" : "soon");
