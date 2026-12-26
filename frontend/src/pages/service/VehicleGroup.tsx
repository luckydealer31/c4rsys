import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { MaintenanceGroupDetail, Vehicle, VehicleRules } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { ownRulesOf } from "./groups";
import { useMaintenanceGroups, useMaintenanceRefresh } from "./hooks";
import { GROUPS_PATH, OwnRulesChoice } from "./MaintenanceGroups";

/** The maintenance group in the card of a vehicle: what it is in, or where to put it — first the
 * groups of its model (customer's decisions of 26.12.2026). */
export function VehicleGroup({ vehicle, rules }: { vehicle: Vehicle; rules: VehicleRules }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const may = can("vehicle.maintenance.rules");
  const refresh = useMaintenanceRefresh();
  const inGroup = rules.group;
  const groups = useMaintenanceGroups(may && !inGroup);
  const [picked, setPicked] = useState("");
  const [own, setOwn] = useState("");
  const [leaving, setLeaving] = useState(false);
  const base = `/c/${company.public_id}/service/maintenance-groups`;
  const change = useCommand<{ group: string; action: "add" | "remove"; vehicle_ids: string[]; own_rules?: string | null }, MaintenanceGroupDetail>(
    (body) => `${base}/${body.group}/${body.action}`,
  );
  const active = (groups.data?.groups ?? []).filter((g) => g.state === "active");
  // The group of the model is offered; any other one is chosen from the list.
  const chosen = picked || (rules.offered_groups[0]?.id ?? "");

  async function run(group: string, action: "add" | "remove") {
    const done = await change.run({ group, action, vehicle_ids: [vehicle.id], ...(action === "add" ? { own_rules: own || null } : {}) });
    if (!done) return;
    setPicked("");
    setOwn("");
    setLeaving(false);
    await refresh();
  }

  if (inGroup) {
    const seen = can("service.view") || can("service.catalog");
    return (
      <div className="vehicle-group" data-testid="vehicle-group">
        <span>
          {t("upkeep.group")}:{" "}
          {seen ? <Link to={companyPath(company, `${GROUPS_PATH}&group=${inGroup.id}`)}>{inGroup.name}</Link> : <strong>{inGroup.name}</strong>}
        </span>{" "}
        {may && !leaving ? (
          <button type="button" className="link small" onClick={() => setLeaving(true)}>
            {t("upkeep.take_out")}
          </button>
        ) : null}
        {leaving ? (
          <div className="group-offer">
            <span className="small">{t("upkeep.out_note")}</span>
            <button type="button" className="secondary small" disabled={change.pending} onClick={() => void run(inGroup.id, "remove")}>
              {t("upkeep.take_out")}
            </button>
          </div>
        ) : null}
        <ErrorMessage error={change.error} />
      </div>
    );
  }
  if (!may || active.length === 0) return null;
  return (
    <div className="vehicle-group" data-testid="vehicle-group">
      {rules.offered_groups.length ? (
        <p className="small">{t("upkeep.model_in", { names: rules.offered_groups.map((g) => `«${g.name}»`).join(", ") })}</p>
      ) : null}
      <div className="group-source">
        <Field label={t("upkeep.group")}>
          <select
            value={chosen}
            onChange={(e) => {
              setPicked(e.target.value);
              setOwn("");
              change.clearError();
            }}
          >
            <option value="">—</option>
            {active.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          className="secondary"
          disabled={!chosen || change.pending || (ownRulesOf(change.error).length > 0 && !own)}
          onClick={() => void run(chosen, "add")}
        >
          {t("upkeep.join")}
        </button>
      </div>
      <OwnRulesChoice error={change.error} value={own} onChange={setOwn} />
    </div>
  );
}
