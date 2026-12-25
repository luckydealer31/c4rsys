import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useApi } from "../../api/queries";
import type { DueRule, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { MomentField } from "../../components/MomentField";
import { Card, ErrorMessage, Field, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment, fromLocalInput } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { chosenFirst, coveredBy, itemsOf, rulesOf, setOf, setsFor, setValue, targetsOf, workOf } from "./arrange";
import { serviceLocations, useContractors, useOperationRefresh, useServicePosts, useWorkSets, zoneOf } from "./hooks";
import { PostSelect } from "./OperationPage";
import { dueText } from "./VehicleService";

/** Vehicles whose maintenance is required or soon; it does not block a rental (§ 9.1.13). A
 * service is made right from the row (customer's decision of 25.12.2026). */
export function MaintenanceDue() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const locations = useLocations();
  const due = useApi<{ due: DueRule[] }>(["maintenance-due", company.public_id], `/c/${company.public_id}/service/maintenance-due`);
  // The rows as they were when the button was pressed: a new reading does not change the window.
  const [opened, setOpened] = useState<{ rule: DueRule; rules: DueRule[] } | null>(null);
  const items = due.data?.due ?? [];
  if (items.length === 0) return null;
  const mayArrange =
    can("service.create") && (serviceLocations(locations.data?.locations).length > 0 || can("service.external"));
  return (
    <Card title={t("service.maintenance_due")}>
      <ul className="due-list">
        {items.map((r) => {
          const open = r.operations ?? [];
          // The service that has this work; until there is one — what else the vehicle is here for.
          const shown = r.arranged ? open.filter((op) => op.arranged) : open;
          return (
            <li key={r.id} data-testid="due-row">
              <div>
                <Link to={companyPath(company, `/vehicles/${r.vehicle_card_id}`)}>{r.vehicle_name}</Link>{" "}
                <span className="badge warn">{t(`service.rule_${r.status.state}`)}</span>
                <div>{r.name}</div>
                <div className="muted small">{t("service.due", { when: dueText(r, r.unit, t, i18n.language) })}</div>
              </div>
              <div className="due-service">
                {shown.map((op) => (
                  <Link key={op.id} className="small" to={companyPath(company, `/service/operations/${op.id}`)}>
                    {t("service.arranged_as", { number: op.number, state: t(`service.state_${op.state}`).toLowerCase() })}
                  </Link>
                ))}
                {r.arranged && shown.length === 0 ? <span className="muted small">{t("service.arranged")}</span> : null}
                {mayArrange && !r.arranged ? (
                  <button
                    type="button"
                    className="secondary small"
                    aria-label={`${t("service.arrange")}: ${r.vehicle_name}, ${r.name}`}
                    onClick={() => setOpened({ rule: r, rules: rulesOf(items, r) })}
                  >
                    {t("service.arrange")}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {opened ? <ArrangeWindow {...opened} onClose={() => setOpened(null)} /> : null}
    </Card>
  );
}

/** What is due for the vehicle, with the works of the catalog, goes to a new operation or to one
 * the vehicle already has. All is filled in, so one press is enough — PROPOSAL (agent). */
function ArrangeWindow({ rule, rules, onClose }: { rule: DueRule; rules: DueRule[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const refresh = useOperationRefresh();
  const locations = useLocations();
  const posts = useServicePosts();
  const query = useWorkSets();
  const sets = query.data?.sets ?? [];
  const contractors = useContractors(can("service.external"));
  const places = serviceLocations(locations.data?.locations);
  const targets = targetsOf(rule);
  const [chosen, setChosen] = useState(() => chosenFirst(rules, rule));
  const [picked, setPicked] = useState<Record<string, string>>({});
  // A vehicle that is here or is expected gets the work in the same service — PROPOSAL (agent).
  const [targetId, setTargetId] = useState(workOf(rule, {}) ? (targets[0]?.id ?? "") : "");
  const target = targets.find((op) => op.id === targetId);
  const [external, setExternal] = useState(places.length === 0);
  const [contractorId, setContractorId] = useState("");
  const [locationId, setLocationId] = useState(rule.location_id ?? "");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [postId, setPostId] = useState("");
  const [written, setWritten] = useState<string | null>(null);
  const arrange = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/maintenance-due/arrange`,
  );
  // § 16.2.2: a single available service location is set by itself.
  const place = external ? undefined : (places.find((l) => l.id === locationId) ?? (places.length === 1 ? places[0] : undefined));
  const zone = zoneOf(place, company);
  const placePosts = (posts.data?.posts ?? []).filter((p) => p.location_id === place?.id && p.state === "active");
  const items = itemsOf(rules, chosen, picked, target !== undefined, sets);
  const names = rules.filter((r) => chosen.includes(r.id)).map((r) => r.name);
  const reason = written ?? t("service.arrange_reason", { works: names.join(", ") });
  const ready = items.length > 0 && (target !== undefined || Boolean((external ? contractorId : place) && reason.trim()));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const what = { vehicle_card_id: rule.vehicle_card_id, items };
    const result = await arrange.run(
      target
        ? { ...what, operation_id: target.id, expected_version: target.version }
        : {
            ...what,
            reason,
            location_id: place?.id ?? null,
            counterparty_id: external ? contractorId : null,
            planned_start: start ? fromLocalInput(start, zone) : null,
            planned_end: end ? fromLocalInput(end, zone) : null,
            post_id: place && placePosts.some((p) => p.id === postId) ? postId : null,
          },
    );
    // A refusal may mean that somebody was first: the list behind the window is read again.
    if (!result) {
      await queryClient.invalidateQueries({ queryKey: ["maintenance-due"] });
      return;
    }
    await refresh();
    onClose();
  }

  return (
    <Modal roomy title={t("service.arrange_title", { vehicle: rule.vehicle_name })} onClose={onClose}>
      <form className="stack due-form" onSubmit={submit}>
        {targets.length ? (
          <fieldset className="intake-records">
            <legend>{t("service.arrange_where")}</legend>
            {targets.map((op) => (
              <label key={op.id}>
                <input type="radio" name="target" checked={targetId === op.id} onChange={() => setTargetId(op.id)} />{" "}
                {t("service.arrange_to", { number: op.number })}: {op.reason}{" "}
                <span className="muted small">
                  {t(`service.state_${op.state}`)}
                  {op.planned_start
                    ? `, ${formatMoment(op.planned_start, zoneOf(places.find((l) => l.id === op.location_id), company), i18n.language)}`
                    : ""}
                </span>
              </label>
            ))}
            <label>
              <input type="radio" name="target" checked={target === undefined} onChange={() => setTargetId("")} />{" "}
              {t("service.arrange_new")}
            </label>
          </fieldset>
        ) : null}
        <fieldset className="intake-records">
          <legend>{t("service.arrange_what")}</legend>
          {rules.map((r) => {
            const works = r.works ?? [];
            const fitting = setsFor(r, sets);
            const set = setOf(r, picked, sets);
            const covered = coveredBy(r, rules, chosen, picked, sets);
            const nothing = works.length === 0;
            const useless = nothing && target !== undefined;
            return (
              <div key={r.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(r.id) && !useless}
                    disabled={useless}
                    onChange={() => setChosen(chosen.includes(r.id) ? chosen.filter((x) => x !== r.id) : [...chosen, r.id])}
                  />{" "}
                  {r.name} <span className="badge warn">{t(`service.rule_${r.status.state}`)}</span>
                </label>
                <div className="due-work small">
                  {nothing ? (
                    <span className="muted">
                      {t(useless ? "service.arrange_no_work_here" : r.system_work || r.work_id ? "service.arrange_no_work" : "service.arrange_own_rule")}
                    </span>
                  ) : covered && !set ? (
                    <span className="muted">{t("service.of_set", { name: covered.name })}</span>
                  ) : works.length + fitting.length === 1 ? (
                    <span className="muted">
                      {t("service.work")}: {works[0]?.name}
                    </span>
                  ) : (
                    <Field label={t("service.work")}>
                      <select
                        value={set ? setValue(set) : (workOf(r, picked) ?? "")}
                        onChange={(e) => setPicked({ ...picked, [r.id]: e.target.value })}
                      >
                        {works.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                        {fitting.length ? (
                          <optgroup label={t("service.sets")}>
                            {fitting.map((s) => (
                              <option key={s.id} value={setValue(s)}>
                                {s.name}
                              </option>
                            ))}
                          </optgroup>
                        ) : null}
                      </select>
                    </Field>
                  )}
                  {set ? <span className="muted">{set.lines.filter((line) => line.work_state === "active").map((line) => line.name).join(", ")}</span> : null}
                </div>
              </div>
            );
          })}
        </fieldset>
        {target ? null : (
          <>
            {can("service.external") && places.length ? (
              <label className="small">
                <input type="checkbox" checked={external} onChange={() => setExternal(!external)} /> {t("service.at_contractor")}
              </label>
            ) : null}
            <div className="row">
              {external ? (
                <Field label={t("service.contractor")}>
                  <select value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
                    <option value="">—</option>
                    {(contractors.data?.counterparties ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : places.length > 1 ? (
                <Field label={t("service.location")}>
                  <select value={place?.id ?? ""} onChange={(e) => { setLocationId(e.target.value); setPostId(""); }}>
                    {place ? null : <option value="">—</option>}
                    {places.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <Field label={t("service.planned_start")}>
                <MomentField value={start} onChange={setStart} />
              </Field>
              <Field label={t("service.planned_end")}>
                <MomentField value={end} onChange={setEnd} />
              </Field>
              {placePosts.length ? <PostSelect posts={placePosts} value={postId} onChange={setPostId} /> : null}
            </div>
            <p className="muted small">{t("service.arrange_time")}</p>
            <Field label={t("service.reason")}>
              <textarea value={reason} onChange={(e) => setWritten(e.target.value)} rows={2} />
            </Field>
            <p className="muted small">{t("service.arrange_internal")}</p>
          </>
        )}
        <ErrorMessage error={arrange.error} />
        <div className="actions">
          <button type="submit" disabled={!ready || arrange.pending}>
            {t(target ? "service.arrange_add" : "service.arrange")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
