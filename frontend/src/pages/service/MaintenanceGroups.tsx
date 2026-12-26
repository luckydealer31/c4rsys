import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import type { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { GroupVehicle, MaintenanceGroup, MaintenanceGroupDetail, MaintenanceRule, VehicleRules } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { DateField } from "../../components/PeriodControl";
import { ErrorMessage, Field, IconButton, Loading, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { useVehicles } from "../vehicles/VehiclesPage";
import { choicesByModel, draftOf, dueText, intervalText, isReady, ownRulesOf, ruleBody, vehicleText, type RuleDraft } from "./groups";
import { useMaintenanceGroup, useMaintenanceGroups, useMaintenanceRefresh } from "./hooks";
import { RuleWork } from "./RuleWork";

/** One maintenance schedule of several vehicles (customer's decisions of 26.12.2026). The look is
 * a PROPOSAL (agent). */

export const GROUPS_PATH = "/settings/maintenance-groups";
const PRESSING = ["required", "soon", "unknown"] as const;

function StateBadge({ state, n }: { state: MaintenanceRule["status"]["state"]; n?: number }) {
  const { t } = useTranslation();
  return (
    <span className={`badge ${state === "ok" ? "ok" : state === "unknown" ? "" : "warn"}`}>
      {t(`service.rule_${state}`)}
      {n === undefined ? "" : `: ${n}`}
    </span>
  );
}

/** The maintenance groups — in the settings of the garage: they are of the vehicles, not of the
 * application «Service», and have no tab of their own (customer's decision of 26.12.2026). */
export function MaintenanceGroupsPage() {
  const group = useSearchParams()[0].get("group");
  return <div className="page">{group ? <GroupPage key={group} id={group} /> : <GroupList />}</div>;
}

function GroupList() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const groups = useMaintenanceGroups();
  const [creating, setCreating] = useState(false);
  const listed = groups.data?.groups ?? [];
  return (
    <>
      <p>
        <Link to={companyPath(company, "/settings?tab=garage")}>← {t("nav.settings")}</Link>
      </p>
      <div className="catalog-row group-title">
        <h1>{t("settings.maintenance_groups")}</h1>
        {can("vehicle.maintenance.rules") && groups.data ? (
          <button type="button" className="secondary" onClick={() => setCreating(true)}>
            {t("upkeep.new_group")}
          </button>
        ) : null}
      </div>
      <p className="muted">{t("upkeep.hint")}</p>
      {groups.isLoading ? <Loading /> : null}
      <ErrorMessage error={groups.error as ApiError | null} />
      {groups.data && listed.length === 0 ? <p>{t("upkeep.none")}</p> : null}
      {listed.length ? (
        <section className="card" data-testid="maintenance-groups">
          {listed.map((g) => (
            <div key={g.id} className="list-link catalog-row" data-testid="maintenance-group">
              <div>
                <Link to={companyPath(company, `${GROUPS_PATH}?group=${g.id}`)}>
                  <strong>{g.name}</strong>
                </Link>{" "}
                {g.state === "archived" ? (
                  <span className="badge">{t("tariffs.archived")}</span>
                ) : (
                  <span className="muted small">{t("upkeep.vehicles", { n: g.vehicle_ids.length + g.hidden })}</span>
                )}{" "}
                <span className="group-marks">
                  {PRESSING.filter((state) => g.counts[state]).map((state) => (
                    <StateBadge key={state} state={state} n={g.counts[state]} />
                  ))}
                </span>
                <GroupRules group={g} />
                {g.outside ? <p className="muted small">{t("upkeep.outside", { n: g.outside })}</p> : null}
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {creating ? <GroupWindow onClose={() => setCreating(false)} /> : null}
    </>
  );
}

function GroupRules({ group }: { group: MaintenanceGroup }) {
  const { t } = useTranslation();
  const unit = t(`vehicles.unit_${group.unit}`);
  return (
    <ul className="set-lines small">
      {group.rules.map((r) => (
        <li key={r.id}>
          {r.name}
          <span className="muted"> — {intervalText(r, unit, t)}</span>
        </li>
      ))}
    </ul>
  );
}

type Shown = "edit" | { add: string[] } | { out: GroupVehicle } | { done: GroupVehicle } | null;

function GroupPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const query = useMaintenanceGroup(id);
  const [shown, setShown] = useState<Shown>(null);
  const close = () => setShown(null);
  const back = (
    <p>
      <Link to={companyPath(company, GROUPS_PATH)}>← {t("settings.maintenance_groups")}</Link>
    </p>
  );
  if (!query.data) {
    return (
      <>
        {back}
        {query.isLoading ? <Loading /> : null}
        <ErrorMessage error={query.error as ApiError | null} />
      </>
    );
  }
  const { group, vehicles, offered } = query.data;
  const active = group.state === "active";
  const may = can("vehicle.maintenance.rules");
  return (
    <>
      {back}
      <h1>
        {group.name} {active ? null : <span className="badge">{t("tariffs.archived")}</span>}
      </h1>
      <section className="card" aria-label={t("upkeep.works")} data-testid="group-rules">
        <div className="catalog-row">
          <h2>{t("upkeep.works")}</h2>
          {may && group.changeable ? <IconButton icon="edit" label={`${t("common.edit")}: ${group.name}`} onClick={() => setShown("edit")} /> : null}
        </div>
        <GroupRules group={group} />
        {may && !group.changeable ? <p className="muted small">{t("upkeep.not_yours")}</p> : null}
      </section>
      {active ? (
        <section className="card group-vehicles" data-testid="group-vehicles">
          <div className="catalog-row">
            <h2>{t("upkeep.in_group")}</h2>
            {may ? (
              <button type="button" className="secondary" onClick={() => setShown({ add: [] })}>
                {t("upkeep.add_vehicles")}
              </button>
            ) : null}
          </div>
          {offered.length ? (
            <div className="group-offer" data-testid="group-offer">
              <span>
                {t("upkeep.offer", { n: offered.length })} <span className="muted">{offered.map(vehicleText).join(", ")}</span>
              </span>
              {may ? (
                <button type="button" className="secondary small" onClick={() => setShown({ add: offered.map((v) => v.id) })}>
                  {t("common.add")}
                </button>
              ) : null}
            </div>
          ) : null}
          {vehicles.length === 0 ? <p className="muted">{t("upkeep.no_vehicles")}</p> : null}
          {vehicles.map((v) => (
            <VehicleRow key={v.id} vehicle={v} may={may} onOut={() => setShown({ out: v })} onDone={() => setShown({ done: v })} />
          ))}
          {group.hidden ? <p className="muted small">{t("upkeep.hidden", { n: group.hidden })}</p> : null}
        </section>
      ) : null}
      {shown === "edit" ? <GroupWindow group={group} onClose={close} /> : null}
      {shown && typeof shown === "object" && "add" in shown ? <AddWindow group={group} first={shown.add} onClose={close} /> : null}
      {shown && typeof shown === "object" && "out" in shown ? <OutWindow group={group} vehicle={shown.out} onClose={close} /> : null}
      {shown && typeof shown === "object" && "done" in shown ? <LastDoneWindow vehicle={shown.done} onClose={close} /> : null}
    </>
  );
}

/** The works of the group for one vehicle: what is next, and what differs from the group. */
function VehicleRow({ vehicle, may, onOut, onDone }: { vehicle: GroupVehicle; may: boolean; onOut: () => void; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const unit = t(`vehicles.unit_${vehicle.unit}`);
  const toWrite = vehicle.rules.some((r) => r.status.base !== "work");
  return (
    <div className="group-vehicle" data-testid="group-vehicle">
      <div className="catalog-row">
        <div>
          <Link to={companyPath(company, `/vehicles/${vehicle.id}?tab=service`)}>
            <strong>{vehicle.name}</strong>
          </Link>{" "}
          <span className="muted small">
            {[vehicleText(vehicle) === vehicle.name ? "" : vehicle.plate, vehicle.odometer ? `${Number(vehicle.odometer)} ${unit}` : ""].filter(Boolean).join(" · ")}
          </span>
        </div>
        {may ? <IconButton icon="close" label={`${t("upkeep.take_out")}: ${vehicleText(vehicle)}`} onClick={onOut} /> : null}
      </div>
      <ul className="group-works small">
        {vehicle.rules.map((r) => (
          <li key={r.id}>
            <span className="group-work-name">{r.name}</span> <StateBadge state={r.status.state} />
            {r.status.state === "unknown" ? null : <div className="muted">{dueText(r, vehicle.unit, t, i18n.language)}</div>}
            {r.from_group ? null : (
              <div>
                {t("upkeep.own")}: {intervalText(r, unit, t)} {may ? <GiveBack rule={r} /> : null}
              </div>
            )}
          </li>
        ))}
      </ul>
      {toWrite && can("vehicle.maintenance.record") ? (
        <button type="button" className="link small" aria-label={`${t("upkeep.last_done")}: ${vehicleText(vehicle)}`} onClick={onDone}>
          {t("upkeep.last_done")}
        </button>
      ) : null}
    </div>
  );
}

/** The rule of the group instead of the own one. */
export function GiveBack({ rule }: { rule: Pick<MaintenanceRule, "id" | "version" | "name"> }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useMaintenanceRefresh();
  const back = useCommand<Record<string, unknown>, VehicleRules>(`/c/${company.public_id}/service/maintenance/${rule.id}/give-back`);
  return (
    <>
      <button
        type="button"
        className="link small"
        aria-label={`${t("upkeep.give_back")}: ${rule.name}`}
        disabled={back.pending}
        onClick={() => void back.run({ expected_version: rule.version }).then((r) => (r ? refresh() : null))}
      >
        {t("upkeep.give_back")}
      </button>
      <ErrorMessage error={back.error} />
    </>
  );
}

function OutWindow({ group, vehicle, onClose }: { group: MaintenanceGroup; vehicle: GroupVehicle; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useMaintenanceRefresh();
  const remove = useCommand<Record<string, unknown>, MaintenanceGroupDetail>(`/c/${company.public_id}/service/maintenance-groups/${group.id}/remove`);
  return (
    <Modal centered title={t("upkeep.out_title", { name: vehicleText(vehicle) })} onClose={onClose}>
      <p>{t("upkeep.out_note")}</p>
      <ErrorMessage error={remove.error} />
      <div className="actions">
        <button
          type="button"
          disabled={remove.pending}
          onClick={async () => {
            if (!(await remove.run({ vehicle_ids: [vehicle.id] }))) return;
            await refresh();
            onClose();
          }}
        >
          {t("upkeep.take_out")}
        </button>
      </div>
    </Modal>
  );
}

/** A new group or its change. The rules may be taken from a vehicle that has them. */
function GroupWindow({ group, onClose }: { group?: MaintenanceGroup; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useMaintenanceRefresh();
  const vehicles = useVehicles(!group);
  const [name, setName] = useState(group?.name ?? "");
  const [unit, setUnit] = useState(group?.unit ?? "");
  const [rules, setRules] = useState<RuleDraft[]>(() => (group ? group.rules.map(draftOf) : [draftOf(null, 0)]));
  const [source, setSource] = useState("");
  const [leaving, setLeaving] = useState(false);
  const base = `/c/${company.public_id}/service/maintenance-groups`;
  const save = useCommand<Record<string, unknown>, MaintenanceGroupDetail>(group ? `${base}/${group.id}` : base, group ? "PATCH" : "POST");
  const archived = group?.state === "archived";
  const archive = useCommand<Record<string, unknown>, MaintenanceGroupDetail>(`${base}/${group?.id ?? ""}/${archived ? "restore" : "archive"}`);
  const kept = (vehicles.data?.vehicles ?? []).filter((v) => v.state === "active" && (v.relation === "own" || v.relation === "managed"));
  // The unit most of the vehicles have, until another one is chosen.
  const usual = kept.filter((v) => v.odometer_unit === "mi").length > kept.length / 2 ? "mi" : "km";
  const chosenUnit = unit || usual;
  const size = group ? group.vehicle_ids.length + group.hidden : 0;
  const change = (key: number, changes: Partial<RuleDraft>) => setRules(rules.map((r) => (r.key === key ? { ...r, ...changes } : r)));
  const next = Math.max(-1, ...rules.map((r) => r.key)) + 1;

  async function done(result: MaintenanceGroupDetail | null) {
    if (!result) return;
    await refresh();
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    await done(await save.run({ name: name.trim(), unit: chosenUnit, rules: rules.map(ruleBody), ...(group ? { expected_version: group.version } : {}) }));
  }

  return (
    <Modal roomy title={group ? t("upkeep.edit_group") : t("upkeep.new_group")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <fieldset className="plain-fields" disabled={archived}>
          <div className="row">
            <Field label={t("tariffs.name")}>
              <input value={name} maxLength={200} placeholder={t("upkeep.name_example")} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={t("upkeep.unit")}>
              <select value={chosenUnit} onChange={(e) => setUnit(e.target.value)}>
                {["km", "mi"].map((u) => (
                  <option key={u} value={u}>
                    {t(`vehicles.unit_${u}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {!group && kept.length ? (
            <TakeRules
              vehicles={kept}
              value={source}
              onPick={setSource}
              onTake={(taken) => {
                setUnit(taken.unit);
                if (taken.rules.length) setRules(taken.rules.map(draftOf));
              }}
            />
          ) : null}
          {rules.map((rule) => (
            <RuleFields
              key={rule.key}
              rule={rule}
              unit={t(`vehicles.unit_${chosenUnit}`)}
              taken={rules.filter((r) => r.key !== rule.key && r.link).map((r) => r.link)}
              onChange={(changes) => change(rule.key, changes)}
              onRemove={rules.length > 1 ? () => setRules(rules.filter((r) => r.key !== rule.key)) : undefined}
            />
          ))}
          <button type="button" className="link small set-add-part" onClick={() => setRules([...rules, draftOf(null, next)])}>
            + {t("upkeep.add_rule")}
          </button>
        </fieldset>
        {size && !leaving ? <p className="muted small">{t("upkeep.change_note", { n: size })}</p> : null}
        {leaving ? <div className="alert warn">{t("upkeep.archive_note", { n: size })}</div> : null}
        <ErrorMessage error={save.error ?? archive.error} />
        <div className="actions">
          {archived ? null : (
            <button type="submit" disabled={save.pending || !name.trim() || !rules.every(isReady)}>
              {group ? t("common.save") : t("upkeep.create")}
            </button>
          )}
          {group ? (
            <button
              type="button"
              className="secondary"
              disabled={archive.pending}
              onClick={async () => {
                if (size && !leaving) setLeaving(true);
                else await done(await archive.run({ expected_version: group.version }));
              }}
            >
              {archived ? t("service.restore") : leaving ? t("upkeep.archive_anyway") : t("service.archive")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

function TakeRules({
  vehicles,
  value,
  onPick,
  onTake,
}: {
  vehicles: { id: string; name: string; characteristics: { plate: string } }[];
  value: string;
  onPick: (id: string) => void;
  onTake: (rules: VehicleRules) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const rules = useApi<VehicleRules>(["maintenance", company.public_id, value], `/c/${company.public_id}/service/vehicles/${value}/maintenance`, Boolean(value));
  const none = rules.data?.rules.length === 0;
  return (
    <div className="group-source">
      <Field label={t("upkeep.take_from")} hint={value && none ? t("upkeep.take_none") : t("upkeep.take_hint")}>
        <select value={value} onChange={(e) => onPick(e.target.value)}>
          <option value="">—</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {vehicleText({ name: v.name, plate: v.characteristics.plate })}
            </option>
          ))}
        </select>
      </Field>
      <button type="button" className="secondary" disabled={!value || !rules.data || none} onClick={() => rules.data && onTake(rules.data)}>
        {t("upkeep.take")}
      </button>
    </div>
  );
}

function RuleFields({
  rule,
  unit,
  taken,
  onChange,
  onRemove,
}: {
  rule: RuleDraft;
  unit: string;
  taken: string[];
  onChange: (changes: Partial<RuleDraft>) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState("");
  const title = rule.name.trim() || t("service.new_rule");
  const number = (key: "interval_days" | "interval_distance" | "remind_days" | "remind_distance", label: string) => (
    <Field label={label}>
      <input inputMode="numeric" value={rule[key]} onChange={(e) => onChange({ [key]: e.target.value })} />
    </Field>
  );
  return (
    <fieldset className="fit-line" aria-label={title} data-testid="group-rule">
      <div className="fit-line-head">
        <RuleWork
          label={t("service.rule_work")}
          value={rule.link}
          taken={taken}
          onPick={(link, name) => {
            // The name follows the chosen work until it is written by hand.
            onChange({ link, ...(name && (!rule.name.trim() || rule.name === picked) ? { name } : {}) });
            setPicked(name);
          }}
        />
        <input aria-label={t("tariffs.name")} placeholder={t("tariffs.name")} maxLength={200} value={rule.name} onChange={(e) => onChange({ name: e.target.value })} />
        {onRemove ? (
          <button type="button" className="link small" aria-label={`${t("fit.remove_line")}: ${title}`} onClick={onRemove}>
            {t("receipts.remove_line")}
          </button>
        ) : null}
      </div>
      <div className="group-numbers">
        {number("interval_days", t("service.interval_days"))}
        {number("interval_distance", t("service.interval_distance", { unit }))}
        {number("remind_days", t("service.remind_days"))}
        {number("remind_distance", t("service.remind_distance", { unit }))}
      </div>
    </fieldset>
  );
}

/** What stays when the vehicles have own rules of the same works: said by the employee. */
export function OwnRulesChoice({ error, value, onChange }: { error: ApiError | null; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  const found = ownRulesOf(error);
  if (found.length === 0) return <ErrorMessage error={error} />;
  return (
    <fieldset className="alert warn own-rules" data-testid="own-rules">
      <legend className="sr-only">{t("upkeep.own_found")}</legend>
      <p>{t("upkeep.own_found")}</p>
      <ul className="set-lines small">
        {found.map((v, i) => (
          <li key={i}>
            {v.name}: {v.rules.join(", ")}
          </li>
        ))}
      </ul>
      {(["keep", "replace"] as const).map((choice) => (
        <label key={choice}>
          <input type="radio" name="own-rules" checked={value === choice} onChange={() => onChange(choice)} /> {t(`upkeep.own_${choice}`)}
        </label>
      ))}
    </fieldset>
  );
}

/** Vehicles are chosen one by one or by the whole model (customer's decision of 26.12.2026). */
function AddWindow({ group, first, onClose }: { group: MaintenanceGroup; first: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useMaintenanceRefresh();
  const vehicles = useVehicles();
  const groups = useMaintenanceGroups();
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<string[]>(first);
  const [own, setOwn] = useState("");
  const add = useCommand<Record<string, unknown>, MaintenanceGroupDetail>(`/c/${company.public_id}/service/maintenance-groups/${group.id}/add`);
  const all = choicesByModel(vehicles.data?.vehicles ?? [], groups.data?.groups ?? [], group.id, "");
  const listed = choicesByModel(vehicles.data?.vehicles ?? [], groups.data?.groups ?? [], group.id, q);
  const moved = all.flatMap((m) => m.vehicles).filter((v) => v.group && chosen.includes(v.id));
  const unresolved = ownRulesOf(add.error).length > 0 && !own;

  function choose(ids: string[], on: boolean) {
    setChosen(on ? [...new Set([...chosen, ...ids])] : chosen.filter((id) => !ids.includes(id)));
    // Another choice of vehicles may have other rules of their own.
    setOwn("");
    add.clearError();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!(await add.run({ vehicle_ids: chosen, own_rules: own || null, move: moved.length > 0 }))) return;
    await refresh();
    onClose();
  }

  return (
    <Modal roomy title={t("upkeep.add_title", { name: group.name })} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <input type="search" aria-label={t("upkeep.search")} placeholder={t("upkeep.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        {vehicles.isLoading || groups.isLoading ? <Loading /> : null}
        {vehicles.data && groups.data && all.length === 0 ? <p className="muted">{t("upkeep.nobody")}</p> : null}
        {all.length && listed.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        <div className="group-choices">
          {listed.map((model) => {
            // A vehicle of another group is taken from there by its own tick only.
            const free = model.vehicles.filter((v) => !v.group).map((v) => v.id);
            const whole = free.length > 0 && free.every((id) => chosen.includes(id));
            return (
              <fieldset key={model.key} className="intake-records" data-testid="model-choices">
                <legend>{model.name || t("upkeep.no_model")}</legend>
                {free.length > 1 ? (
                  <label className="muted">
                    <input type="checkbox" checked={whole} onChange={() => choose(free, !whole)} /> {t("upkeep.whole_model", { n: free.length })}
                  </label>
                ) : null}
                {model.vehicles.map((v) => (
                  <label key={v.id}>
                    <input type="checkbox" checked={chosen.includes(v.id)} onChange={(e) => choose([v.id], e.target.checked)} /> {vehicleText(v)}{" "}
                    {v.group ? <span className="muted small">{t("service.group_now", { name: v.group })}</span> : null}
                  </label>
                ))}
              </fieldset>
            );
          })}
        </div>
        {moved.length ? <p className="small">{t("upkeep.moved", { names: moved.map((v) => `${vehicleText(v)} (${v.group})`).join(", ") })}</p> : null}
        <OwnRulesChoice error={add.error} value={own} onChange={setOwn} />
        <div className="actions">
          <button type="submit" disabled={add.pending || chosen.length === 0 || unresolved}>
            {t("upkeep.add_chosen", { n: chosen.length })}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type Done = { on: string; odometer: string };

/** When the works were done last: the rules of a group are there at once, what to count from is
 * known of each vehicle only. A work done in «Service» counts by itself and is not asked. */
function LastDoneWindow({ vehicle, onClose }: { vehicle: GroupVehicle; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useMaintenanceRefresh();
  const rules = vehicle.rules.filter((r) => r.status.base !== "work");
  // Only what was typed here; the rest is as the rule has it.
  const [typed, setTyped] = useState<Record<string, Partial<Done>>>({});
  const rows = rules.map((rule) => {
    const was: Done = { on: rule.last_done_on ?? "", odometer: rule.last_done_odometer ? String(Number(rule.last_done_odometer)) : "" };
    const now: Done = { ...was, ...typed[rule.id] };
    return { rule, now, changed: now.on !== was.on || now.odometer.trim() !== was.odometer };
  });
  const save = useCommand<Record<string, unknown>, VehicleRules>(`/c/${company.public_id}/service/vehicles/${vehicle.id}/maintenance/last-done`);
  const unit = t(`vehicles.unit_${vehicle.unit}`);
  const changed = rows.filter((row) => row.changed);
  const set = (id: string, changes: Partial<Done>) => setTyped({ ...typed, [id]: { ...typed[id], ...changes } });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const items = changed.map(({ rule, now }) => ({
      rule_id: rule.id,
      expected_version: rule.version,
      last_done_on: now.on || null,
      last_done_odometer: now.odometer.trim().replace(",", ".") || null,
    }));
    if (!(await save.run({ items }))) return;
    await refresh();
    onClose();
  }

  return (
    <Modal roomy title={t("upkeep.last_done_title", { name: vehicleText(vehicle) })} info={t("upkeep.last_done_hint")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {rows.map(({ rule, now }) => (
          <fieldset key={rule.id} className="last-done" aria-label={rule.name} data-testid="last-done">
            <strong>{rule.name}</strong>
            <Field label={t("upkeep.date")}>
              <DateField value={now.on} onChange={(on) => set(rule.id, { on })} />
            </Field>
            <Field label={t("upkeep.mileage", { unit })}>
              <input inputMode="decimal" value={now.odometer} onChange={(e) => set(rule.id, { odometer: e.target.value })} />
            </Field>
          </fieldset>
        ))}
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || changed.length === 0}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
