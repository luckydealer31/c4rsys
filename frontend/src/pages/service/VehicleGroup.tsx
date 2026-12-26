import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useApi } from "../../api/queries";
import type { MaintenanceGroupDetail, ReadyRules, VehicleRules } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { conflictsOf, intervalText, ownRulesOf, readyChoice, vehicleText } from "./groups";
import { useMaintenanceRefresh } from "./hooks";
import { GROUPS_PATH, OwnRulesChoice } from "./MaintenanceGroups";

/** The maintenance group the vehicle is in; it is kept in the settings of the garage. */
export function VehicleGroup({ vehicleId, group }: { vehicleId: string; group: { id: string; name: string } }) {
  const { t } = useTranslation();
  const company = useCompany();
  const may = useCan()("vehicle.maintenance.rules");
  const refresh = useMaintenanceRefresh();
  const [leaving, setLeaving] = useState(false);
  const remove = useCommand<Record<string, unknown>, MaintenanceGroupDetail>(`/c/${company.public_id}/service/maintenance-groups/${group.id}/remove`);
  return (
    <div className="vehicle-group" data-testid="vehicle-group">
      <span>
        {t("upkeep.group")}: {may ? <Link to={companyPath(company, `${GROUPS_PATH}?group=${group.id}`)}>{group.name}</Link> : <strong>{group.name}</strong>}
      </span>{" "}
      {may && !leaving ? (
        <button type="button" className="link small" onClick={() => setLeaving(true)}>
          {t("upkeep.take_out")}
        </button>
      ) : null}
      {leaving ? (
        <div className="group-offer">
          <span className="small">{t("upkeep.out_note")}</span>
          <button
            type="button"
            className="secondary small"
            disabled={remove.pending}
            onClick={() => void remove.run({ vehicle_ids: [vehicleId] }).then((done) => (done ? refresh() : null))}
          >
            {t("upkeep.take_out")}
          </button>
        </div>
      ) : null}
      <ErrorMessage error={remove.error} />
    </div>
  );
}

/** The rules are not written anew where the company has them: they are taken from a maintenance
 * group or from another vehicle, those of the same model first (customer's decision of
 * 26.12.2026). A group goes on keeping them; from a vehicle they are copied without the history
 * (§ 9.1.12), and what matches is kept or replaced by the employee. */
export function TakeReadyRules({ vehicleId, empty }: { vehicleId: string; empty: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useMaintenanceRefresh();
  const base = `/c/${company.public_id}/service`;
  const ready = useApi<ReadyRules>(["maintenance", company.public_id, vehicleId, "ready"], `${base}/vehicles/${vehicleId}/maintenance/ready`);
  const [picked, setPicked] = useState<string | null>(null);
  const [own, setOwn] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  // To a vehicle without rules the first of its model is offered at once.
  const chosen = picked ?? readyChoice(ready.data, empty);
  const [kind, id = ""] = chosen.split(":");
  const group = kind === "group" ? ready.data?.groups.find((g) => g.id === id) : undefined;
  const source = useApi<VehicleRules>(["maintenance", company.public_id, id], `${base}/vehicles/${id}/maintenance`, kind === "vehicle");
  const join = useCommand<Record<string, unknown>, MaintenanceGroupDetail>(`${base}/maintenance-groups/${id}/add`);
  const copy = useCommand<Record<string, unknown>, VehicleRules>(`${base}/vehicles/${vehicleId}/maintenance/copy`);
  const shown = group ?? (kind === "vehicle" ? source.data : undefined);
  const conflicts = conflictsOf(copy.error);
  const undecided = group ? ownRulesOf(join.error).length > 0 && !own : conflicts.some((c) => !choices[c.rule]);
  if (!ready.data || ready.data.groups.length + ready.data.vehicles.length === 0) return null;

  function pick(value: string) {
    setPicked(value);
    setOwn("");
    setChoices({});
    join.clearError();
    copy.clearError();
  }

  async function take() {
    const done = group ? await join.run({ vehicle_ids: [vehicleId], own_rules: own || null }) : await copy.run({ from_vehicle_id: id, choices });
    if (!done) return;
    pick("");
    await refresh();
  }

  const options = (vehicles: ReadyRules["vehicles"]) =>
    vehicles.map((v) => (
      <option key={v.id} value={`vehicle:${v.id}`}>
        {vehicleText(v)}
      </option>
    ));
  const alike = ready.data.vehicles.filter((v) => v.same_model);
  const others = ready.data.vehicles.filter((v) => !v.same_model);
  return (
    <section className="ready-rules" aria-label={t("upkeep.ready")} data-testid="ready-rules">
      <h3>{t("upkeep.ready")}</h3>
      <div className="group-source">
        <Field label={t("upkeep.ready_from")}>
          <select value={chosen} onChange={(e) => pick(e.target.value)}>
            <option value="">—</option>
            {ready.data.groups.length ? (
              <optgroup label={t("upkeep.ready_groups")}>
                {ready.data.groups.map((g) => (
                  <option key={g.id} value={`group:${g.id}`}>
                    {g.same_model ? t("upkeep.ready_same", { name: g.name }) : g.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {alike.length ? <optgroup label={t("upkeep.ready_alike")}>{options(alike)}</optgroup> : null}
            {others.length ? <optgroup label={t("upkeep.ready_others")}>{options(others)}</optgroup> : null}
          </select>
        </Field>
        <button type="button" className="secondary" disabled={!shown || undecided || join.pending || copy.pending} onClick={() => void take()}>
          {t("upkeep.ready_take")}
        </button>
      </div>
      {shown ? (
        <>
          <ul className="set-lines small">
            {shown.rules.map((r) => (
              <li key={r.id}>
                {r.name}
                <span className="muted"> — {intervalText(r, t(`vehicles.unit_${shown.unit}`), t)}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">{group ? t("upkeep.ready_group_note") : t("upkeep.ready_vehicle_note")}</p>
        </>
      ) : null}
      {group ? <OwnRulesChoice error={join.error} value={own} onChange={setOwn} /> : null}
      {conflicts.map((c) => (
        <fieldset key={c.rule} className="plain-fields small copy-conflict">
          <legend>{t("service.copy_conflict", { name: c.name })}</legend>
          {(["keep", "replace"] as const).map((choice) => (
            <label key={choice}>
              <input
                type="radio"
                name={`copy-${c.rule}`}
                checked={choices[c.rule] === choice}
                onChange={() => setChoices({ ...choices, [c.rule]: choice })}
              />{" "}
              {t(`service.${choice}_existing`)}
            </label>
          ))}
        </fieldset>
      ))}
      {conflicts.length === 0 ? <ErrorMessage error={copy.error} /> : null}
    </section>
  );
}
