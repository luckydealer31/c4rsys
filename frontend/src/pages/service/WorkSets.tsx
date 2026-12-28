import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { ServiceOperation, ServiceSetPart, ServiceWork, ServiceWorkSet } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, Modal } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { useCatalogPrices, useContractors, useOperationAnswer, useOperationRefresh, useServiceWorks, useWorkGroups, useWorkSets, workTerms } from "./hooks";
import { useWarehouseChoices } from "./Parts";
import { groupWorks, offered, toggleSet, toggleWork, worksOfSet, type Choice } from "./sets";

/** Sets and groups of works where works are chosen (customer's decision of 25.12.2026); the look
 * is a PROPOSAL (agent). */

/** The works for a `select`, under the names of their groups. */
export function WorkOptions({ works }: { works: ServiceWork[] }) {
  const { t } = useTranslation();
  const groups = useWorkGroups();
  const found = groupWorks(works, groups.data?.groups ?? []);
  const prices = useCatalogPrices();
  const option = (w: ServiceWork) => (
    <option key={w.id} value={w.id}>
      {[w.name, workTerms(w, t, prices)].filter(Boolean).join(" · ")}
    </option>
  );
  if (found.every((g) => g.id === null)) return <>{works.map(option)}</>;
  return (
    <>
      {found.map((g) => (
        <optgroup key={g.id ?? ""} label={g.name ?? t("service.no_group")}>
          {g.works.map(option)}
        </optgroup>
      ))}
    </>
  );
}

/** The works of a new operation: a set chooses its works at once, any of them can be unticked. */
export function WorkPicker({ value, onChange }: { value: Choice; onChange: (value: Choice) => void }) {
  const { t } = useTranslation();
  const prices = useCatalogPrices();
  const works = useServiceWorks();
  const groups = useWorkGroups();
  const query = useWorkSets();
  const sets = (query.data?.sets ?? []).filter((s) => s.state === "active" && worksOfSet(s).length > 0);
  const active = (works.data?.works ?? []).filter((w) => w.state === "active");
  const found = groupWorks(active, groups.data?.groups ?? []);
  const withParts = sets.some((s) => value.sets.includes(s.id) && s.lines.some((line) => value.works.includes(line.work_id) && line.parts.length));
  if (works.data && active.length === 0) return <p className="muted">{t("service.no_works")}</p>;
  return (
    <div className="work-picker">
      {sets.length ? (
        <div className="work-sets" role="group" aria-label={t("service.sets")}>
          {sets.map((s) => {
            const on = value.sets.includes(s.id);
            return (
              <button key={s.id} type="button" className={`toggle ${on ? "on" : ""}`} aria-pressed={on} onClick={() => onChange(toggleSet(value, sets, s))}>
                {s.name}
              </button>
            );
          })}
        </div>
      ) : null}
      {found.map((g) => (
        <div key={g.id ?? ""} className="toggle-grid">
          {found.length > 1 || g.id ? <div className="muted small">{g.name ?? t("service.no_group")}</div> : null}
          {g.works.map((w) => (
            <label key={w.id} className="small">
              <input type="checkbox" checked={value.works.includes(w.id)} onChange={() => onChange(toggleWork(value, sets, w.id))} /> {w.name}{" "}
              <span className="muted">{workTerms(w, t, prices)}</span>
            </label>
          ))}
        </div>
      ))}
      {withParts ? <p className="muted small">{t("service.set_parts_later")}</p> : null}
    </div>
  );
}

/** A part of a set for one work: `owner` is a work of the catalog or of the operation. */
export type Row = Omit<ServiceSetPart, "job_id"> & { key: string; owner: string };

type Stock = { stock: { item_id: string; free: string; expired: string }[] };

/** Which parts are taken, from which warehouse and how many. What is not there cannot be taken
 * (§ 11.8.3), so the fields begin with what the warehouse can give. `off` — the rows not ticked at
 * once. */
export function usePartsChoice(rows: Row[], locationId: string | null, off: string[] = []) {
  const company = useCompany();
  const can = useCan();
  const warehouses = useWarehouseChoices();
  const may = can("warehouse.issue") || can("warehouse.reserve");
  const [picked, setPicked] = useState<string | null>(null);
  const [written, setWritten] = useState<Record<string, string>>({});
  const [without, setWithout] = useState<string[]>(off);
  const [issue, setIssue] = useState(false);
  // The only warehouse, or that of the location of the service, is set by itself.
  const near = warehouses.length === 1 ? warehouses[0] : warehouses.find((w) => w.location_id === locationId);
  const context = may && rows.length ? (picked ?? near?.context_id ?? "") : "";
  const items = [...new Set(rows.map((r) => r.item_id))].sort();
  const stock = useApi<Stock>(
    ["parts-stock", company.public_id, context, items.join()],
    `/c/${company.public_id}/service/parts-stock?context_id=${context}${items.map((id) => `&item_id=${id}`).join("")}`,
    Boolean(context),
  );
  const known = stock.data?.stock ?? [];
  const offers = offered(rows, Object.fromEntries(known.map((s) => [s.item_id, Number(s.free)])));
  const quantity = (row: Row) => written[row.key] ?? String(offers[row.key]?.give ?? 0);
  const there = (row: Row) => (offers[row.key]?.free ?? 0) > 0;
  const taken = (row: Row) => there(row) && !without.includes(row.key);
  const amount = (row: Row) => quantity(row).trim().replace(",", ".");
  return {
    may,
    warehouses,
    context,
    setContext: (id: string) => {
      setPicked(id);
      setWritten({});
    },
    issue,
    setIssue,
    error: stock.error instanceof ApiError ? stock.error : null,
    loading: Boolean(context) && !stock.data && !stock.error,
    free: (row: Row) => offers[row.key]?.free ?? 0,
    expired: (row: Row) => Number(known.find((s) => s.item_id === row.item_id)?.expired ?? 0),
    there,
    taken,
    quantity,
    write: (row: Row, value: string) => setWritten({ ...written, [row.key]: value }),
    toggle: (row: Row) => setWithout(without.includes(row.key) ? without.filter((k) => k !== row.key) : [...without, row.key]),
    /** Every taken part has a quantity. */
    ready: rows.filter(taken).every((row) => Number(amount(row)) > 0),
    some: rows.some(taken),
    /** What is there and is unticked is said not to be needed; what is not there is said nothing
     * about: the card reminds of it. */
    body: (owner: "work_id" | "job_id") =>
      context
        ? {
            context_id: context,
            issue,
            parts: rows.filter(there).map((row) => ({ [owner]: row.owner, item_id: row.item_id, quantity: taken(row) ? amount(row) : "0" })),
          }
        : {},
  };
}

type PartsChoice = ReturnType<typeof usePartsChoice>;

export function PartRow({ row, choice }: { row: Row; choice: PartsChoice }) {
  const { t } = useTranslation();
  const unit = t(`warehouse.unit_short_${row.unit}`);
  const need = Number(row.quantity);
  if (!choice.context || choice.error || choice.loading) {
    return (
      <div className="set-part small muted">
        {row.name}, {need} {unit}
      </div>
    );
  }
  const free = choice.free(row);
  const expired = choice.expired(row);
  return (
    <div className="set-part small">
      <label>
        <input type="checkbox" checked={choice.taken(row)} disabled={!choice.there(row)} onChange={() => choice.toggle(row)} /> {row.name}
      </label>
      {choice.there(row) ? (
        <span className="set-part-quantity">
          <input
            inputMode="decimal"
            aria-label={`${row.name}, ${unit}`}
            value={choice.quantity(row)}
            disabled={!choice.taken(row)}
            onChange={(e) => choice.write(row, e.target.value)}
          />{" "}
          {unit}
        </span>
      ) : null}
      {free < need ? (
        <span className="badge warn">{free > 0 ? t("service.set_part_short", { need, free, unit }) : t("service.set_part_none", { need, unit })}</span>
      ) : (
        <span className="muted">{t("service.set_part_free", { free, unit })}</span>
      )}
      {free < need && expired > 0 ? <span className="muted">{t("service.set_part_expired", { expired, unit })}</span> : null}
    </div>
  );
}

export function PartsWarehouse({ choice, rows }: { choice: PartsChoice; rows: Row[] }) {
  const { t } = useTranslation();
  const can = useCan();
  if (rows.length === 0) return null;
  if (!choice.may || choice.warehouses.length === 0) return <p className="muted small">{t("service.set_parts_other")}</p>;
  return (
    <>
      <div className="row">
        <Field label={t("service.set_parts_from")}>
          <select value={choice.context} onChange={(e) => choice.setContext(e.target.value)}>
            <option value="">{t("service.set_parts_not_now")}</option>
            {choice.warehouses.map((w) => (
              <option key={w.context_id} value={w.context_id}>
                {w.location_name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {choice.context && can("warehouse.issue") ? (
        <label className="small">
          <input type="checkbox" checked={choice.issue} onChange={(e) => choice.setIssue(e.target.checked)} /> {t("service.set_parts_issue")}
        </label>
      ) : null}
      <ErrorMessage error={choice.error} />
    </>
  );
}

const rowOf = (part: Omit<ServiceSetPart, "job_id">, owner: string): Row => ({ ...part, owner, key: `${owner}:${part.item_id}` });

/** A set for an operation: its works and their parts are added by one press. */
export function AddSet({ op, set, onAdded }: { op: ServiceOperation; set: ServiceWorkSet; onAdded: (names: string[]) => void }) {
  const { t } = useTranslation();
  const prices = useCatalogPrices();
  const company = useCompany();
  const can = useCan();
  const refresh = useOperationRefresh();
  const answer = useOperationAnswer();
  const works = useServiceWorks();
  const contractors = useContractors(can("service.external"));
  const lines = set.lines.filter((line) => line.work_state === "active");
  // What waits in the operation already is not added a second time by itself — PROPOSAL (agent).
  const here = op.jobs.filter((j) => j.state === "planned" || j.state === "in_progress").map((j) => j.work_id);
  const [chosen, setChosen] = useState(() => lines.map((line) => line.work_id).filter((id) => !here.includes(id)));
  const [contractorId, setContractorId] = useState("");
  const rows = lines.filter((line) => chosen.includes(line.work_id)).flatMap((line) => line.parts.map((part) => rowOf(part, line.work_id)));
  const choice = usePartsChoice(rows, op.location_id);
  const add = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/operations/${op.id}/sets`,
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await add.run({
      expected_version: op.version,
      set_id: set.id,
      work_ids: chosen,
      contractor_id: contractorId || null,
      ...choice.body("work_id"),
    });
    if (!result) return;
    // Told first: it takes the set out of the window, so it cannot be added a second time.
    onAdded(lines.filter((line) => chosen.includes(line.work_id)).map((line) => line.name));
    await answer(result.operation);
    await refresh();
  }
  return (
    <form className="stack" onSubmit={submit}>
      <fieldset className="intake-records">
        <legend>{t("service.set_contents")}</legend>
        {lines.map((line) => {
          const work = works.data?.works.find((w) => w.id === line.work_id);
          const on = chosen.includes(line.work_id);
          return (
            <div key={line.work_id} className="set-work">
              <label>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => setChosen(on ? chosen.filter((id) => id !== line.work_id) : [...chosen, line.work_id])}
                />{" "}
                {line.name} {work ? <span className="muted small">{workTerms(work, t, prices)}</span> : null}{" "}
                {here.includes(line.work_id) ? <span className="badge">{t("service.set_work_here")}</span> : null}
              </label>
              {on ? line.parts.map((part) => <PartRow key={part.item_id} row={rowOf(part, line.work_id)} choice={choice} />) : null}
            </div>
          );
        })}
      </fieldset>
      <PartsWarehouse choice={choice} rows={rows} />
      {can("service.external") && op.location_id && (contractors.data?.counterparties ?? []).length ? (
        <div className="row">
          <Field label={t("service.performer")}>
            <select value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
              <option value="">{t("service.own_staff")}</option>
              {(contractors.data?.counterparties ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      ) : null}
      <ErrorMessage error={add.error} />
      <div className="actions">
        <button type="submit" disabled={add.pending || chosen.length === 0 || choice.loading || !choice.ready}>
          {t("service.add_set")}
        </button>
      </div>
    </form>
  );
}

/** What the sets of the works have and the works were not given yet, with the way to take it. */
export function SetPartsNote({ op, onTake }: { op: ServiceOperation; onTake: () => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const parts = op.set_parts ?? [];
  if (parts.length === 0) return null;
  const may = can("service.create") && (can("warehouse.issue") || can("warehouse.reserve"));
  return (
    <div className="set-parts-note small" data-testid="set-parts">
      <span>
        {t("service.set_parts_left")}: {parts.map((p) => `${p.name}, ${Number(p.quantity)} ${t(`warehouse.unit_short_${p.unit}`)}`).join("; ")}
      </span>
      {may ? (
        <button type="button" className="secondary small" onClick={onTake}>
          {t("service.set_parts_take")}
        </button>
      ) : null}
    </div>
  );
}

/** The parts of the sets for the works that are in the operation already. */
export function TakeParts({ op, onClose }: { op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  // The list as it was when the window was opened.
  const [rows] = useState(() => (op.set_parts ?? []).map(({ job_id, ...part }) => rowOf(part, job_id)));
  const choice = usePartsChoice(rows, op.location_id);
  const take = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/operations/${op.id}/parts`,
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!(await take.run({ expected_version: op.version, ...choice.body("job_id") }))) return;
    await refresh();
    onClose();
  }
  const jobs = op.jobs.filter((job) => rows.some((row) => row.owner === job.id));
  return (
    <Modal roomy title={t("service.set_parts_title")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <PartsWarehouse choice={choice} rows={rows} />
        <fieldset className="intake-records">
          <legend>{t("service.set_parts")}</legend>
          {jobs.map((job) => (
            <div key={job.id} className="set-work">
              <div>{job.name}</div>
              {rows.filter((row) => row.owner === job.id).map((row): ReactNode => <PartRow key={row.key} row={row} choice={choice} />)}
            </div>
          ))}
        </fieldset>
        <ErrorMessage error={take.error} />
        <div className="actions">
          <button type="submit" disabled={take.pending || !choice.context || choice.loading || !choice.some || !choice.ready}>
            {t("service.set_parts_take")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
