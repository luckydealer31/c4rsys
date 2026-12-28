import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { FitItem, FitLine, OperationFit, ServiceOperation } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, IconButton, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { fitName, fitTerms, isAbout, lineName, notWritten, rowsToTake, waitingJobs, withUsed } from "./fit";
import { FitWindow, useItemText } from "./FitCatalog";
import { useHeld, useOperationFit, useOperationRefresh } from "./hooks";
import { PartRow, PartsWarehouse, usePartsChoice } from "./WorkSets";

/** What suits the vehicle of an operation and how much of it there is (customer's decision of
 * 25.12.2026). A hint: it forbids nothing (§ 11.1.13). The look is a PROPOSAL (agent). */
export function FitCard({ op }: { op: ServiceOperation }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const dropped = op.state === "cancelled" || op.state === "terminated";
  const hint = useOperationFit(op.id, !dropped).data;
  const itemText = useItemText();
  const [shown, setShown] = useState<"take" | { edit: string | null; add: boolean } | null>(null);
  if (dropped || !hint) return null;
  const { vehicle, fits, kinds, marked } = hint;
  const may = can("service.catalog");
  const known = Boolean(vehicle.make && vehicle.model);
  // A new item is named by whoever sees the catalog of the warehouse.
  const fresh = may && can("warehouse.view") && known ? notWritten(fits, hint.used) : [];
  if (!may && fits.length === 0 && marked.length === 0) return null;
  if (!known && marked.length === 0) {
    return (
      <section className="card" data-testid="fit-card">
        <h2>{t("fit.title")}</h2>
        <p className="muted small">
          {t("fit.no_model")}{" "}
          {can("vehicle.view") ? <Link to={companyPath(company, `/vehicles/${op.vehicle_card_id}`)}>{t("fit.open_vehicle")}</Link> : null}
        </p>
      </section>
    );
  }
  const mayTake =
    can("service.create") &&
    (can("warehouse.issue") || can("warehouse.reserve")) &&
    waitingJobs(op.jobs).length > 0 &&
    fits.some((fit) => fit.lines.some((line) => line.items.some((i) => i.active)));
  const edited = typeof shown === "object" && shown ? fits.find((fit) => fit.id === shown.edit) : undefined;
  return (
    <section className="card" data-testid="fit-card">
      <div className="order-contents-head">
        <h2>
          {t("fit.title")}
          {known ? `: ${fitName(vehicle)}` : ""}
        </h2>
        {mayTake ? (
          <div className="actions">
            <button type="button" className="secondary small" onClick={() => setShown("take")}>
              {t("service.set_parts_take")}
            </button>
          </div>
        ) : null}
      </div>
      {fits.map((fit) => (
        <div key={fit.id} className="fit-entry" data-testid="fit-entry">
          <div className="fit-entry-head muted small">
            <span>{fitTerms(fit, t) || t("fit.all_versions")}</span>
            {may ? <IconButton icon="edit" label={t("fit.edit_model")} onClick={() => setShown({ edit: fit.id, add: false })} /> : null}
          </div>
          <Lines lines={fit.lines} hint={hint} op={op} />
        </div>
      ))}
      {may && known && fits.length === 0 ? (
        <div className="set-parts-note small">
          <span>{t("fit.not_written")}</span>
          <button type="button" className="secondary small" onClick={() => setShown({ edit: null, add: true })}>
            {t("fit.write")}
          </button>
        </div>
      ) : null}
      {marked.length ? (
        <details className="small fit-more" open={fits.length === 0}>
          <summary>{t("fit.marked", { n: marked.length })}</summary>
          <ul className="set-lines">
            {marked.map((item) => (
              <li key={item.item_id}>
                {item.name} <InStock item={item} hint={hint} op={op} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {fits.length && fresh.length ? (
        <div className="set-parts-note small fit-remember" data-testid="fit-remember">
          <span>
            {t("fit.fresh")}: {fresh.map(itemText).join("; ")}
          </span>
          <button type="button" className="secondary small" onClick={() => setShown({ edit: fits[0]?.id ?? null, add: true })}>
            {t("fit.remember")}
          </button>
        </div>
      ) : null}
      {shown === "take" ? <TakeFit op={op} hint={hint} onClose={() => setShown(null)} /> : null}
      {typeof shown === "object" && shown ? (
        <FitWindow
          fit={edited}
          first={{ vehicle_type: vehicle.vehicle_type, make: vehicle.make, model: vehicle.model, engine_volume_cc: vehicle.engine_volume_cc }}
          lines={shown.add ? withUsed(edited?.lines ?? [], fresh, kinds) : undefined}
          kinds={kinds}
          onClose={() => setShown(null)}
        />
      ) : null}
    </section>
  );
}

/** The lines about the works of the operation stand first; the rest is folded, unless there is
 * nothing about them. */
function Lines({ lines, hint, op }: { lines: FitLine[]; hint: OperationFit; op: ServiceOperation }) {
  const { t } = useTranslation();
  const near = lines.filter((line) => isAbout(line, op.jobs, hint.kinds));
  const rest = lines.filter((line) => !near.includes(line));
  if (near.length === 0) return <LineList lines={lines} hint={hint} op={op} />;
  return (
    <>
      <LineList lines={near} hint={hint} op={op} />
      {rest.length ? (
        <details className="small fit-more">
          <summary>{t("fit.rest", { n: rest.length })}</summary>
          <LineList lines={rest} hint={hint} op={op} />
        </details>
      ) : null}
    </>
  );
}

function LineList({ lines, hint, op }: { lines: FitLine[]; hint: OperationFit; op: ServiceOperation }) {
  const { t } = useTranslation();
  const itemText = useItemText();
  return (
    <dl className="fit-lines small">
      {lines.map((line) => (
        <div key={line.kind || line.name}>
          <dt>{lineName(line, t)}</dt>
          <dd>
            {line.note ? <div>{line.note}</div> : null}
            {line.items.map((item) => (
              <div key={item.item_id}>
                {itemText(item)} <InStock item={item} need={Number(item.quantity)} hint={hint} op={op} />
              </div>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Free now in the warehouses the employee sees; a warehouse is named when it is not the one of
 * the location of the service. */
function InStock({ item, need = 0, hint, op }: { item: Omit<FitItem, "quantity">; need?: number; hint: OperationFit; op: ServiceOperation }) {
  const { t } = useTranslation();
  if (!item.active) return <span className="badge">{t("tariffs.archived")}</span>;
  if (!hint.stock) return null;
  const unit = t(`warehouse.unit_short_${item.unit}`);
  const rows = hint.stock[item.item_id] ?? [];
  if (rows.length === 0) return <span className="badge warn">{t("fit.none")}</span>;
  const here = rows.length === 1 ? rows.find((r) => r.location_id === op.location_id) : undefined;
  const text = here
    ? t("service.set_part_free", { free: Number(here.free), unit })
    : rows.map((r) => `${r.location_name}: ${Number(r.free)} ${unit}`).join(" · ");
  const enough = rows.some((r) => Number(r.free) >= need);
  return <span className={enough ? "badge ok" : "badge warn"}>{text}</span>;
}

/** The items that suit are taken from a warehouse for the works of the operation, by the same
 * command as the parts of the sets. */
function TakeFit({ op, hint, onClose }: { op: ServiceOperation; hint: OperationFit; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const [held, hold] = useHeld();
  const jobs = waitingJobs(op.jobs);
  // The list as it was when the window was opened.
  const [first] = useState(() => rowsToTake(hint.fits, op.jobs, hint.used, hint.kinds));
  const [owners, setOwners] = useState<Record<string, string>>({});
  const rows = first.map((row) => ({ ...row, owner: owners[row.key] ?? row.owner }));
  const choice = usePartsChoice(
    rows,
    op.location_id,
    first.filter((row) => !row.on).map((row) => row.key),
  );
  const take = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(`/c/${company.public_id}/service/operations/${op.id}/parts`);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await take.run({ expected_version: op.version, ...choice.body("job_id") });
    if (!result) return;
    // What is taken already is known from the hint: it is read before the window is closed.
    await hold(refresh(result));
    onClose();
  }
  const lines = [...new Set(rows.map((row) => row.line))];
  return (
    <Modal roomy title={t("fit.take_title")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <PartsWarehouse choice={choice} rows={rows} />
        <fieldset className="intake-records">
          <legend>{fitName(hint.vehicle)}</legend>
          {lines.map((line) => (
            <div key={rows.find((row) => row.line === line)?.key} className="set-work">
              <div>
                {lineName(line, t)} <span className="muted small">{line.note}</span>
              </div>
              {rows
                .filter((row) => row.line === line)
                .map((row) => (
                  <div key={row.key} className="fit-take">
                    <PartRow row={row} choice={choice} />
                    {row.here ? <span className="badge">{t("fit.here")}</span> : null}
                    {choice.context && choice.taken(row) && jobs.length > 1 ? (
                      <label className="fit-for small">
                        <span className="muted">{t("fit.for_work")}</span>
                        <select value={row.owner} onChange={(e) => setOwners({ ...owners, [row.key]: e.target.value })}>
                          {jobs.map((job) => (
                            <option key={job.id} value={job.id}>
                              {job.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>
                ))}
            </div>
          ))}
        </fieldset>
        <ErrorMessage error={take.error} />
        <div className="actions">
          <button type="submit" disabled={take.pending || held || !choice.context || choice.loading || !choice.some || !choice.ready}>
            {t("service.set_parts_take")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
