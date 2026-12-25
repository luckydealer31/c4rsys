import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { CatalogMake, CatalogModel, FitItem, FitKind, FitLine, ServiceFit } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, IconButton, Loading, Modal } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { useVehicles } from "../vehicles/VehiclesPage";
import { ItemPicker } from "../warehouse/Receipts";
import { fitName, fitTerms, fitText, lineName, modelsWithout, nameKey, type ModelName } from "./fit";
import { useServiceFits } from "./hooks";

/** What suits a model of vehicles (customer's decision of 25.12.2026): the oil and its amount, the
 * filters, the pads, the pressure in the tyres. The look is a PROPOSAL (agent). */

/** What a new entry begins with. */
export type FitDraft = ModelName & Partial<Pick<ServiceFit, "year_from" | "year_to" | "engine_volume_cc">> & { lines?: FitLine[] };

const NEW: FitDraft = { vehicle_type: "", make: "", model: "" };

/** How many models of the own vehicles are offered at once. */
const OFFERED = 8;

/** An item with its amount: «Oil 10W-30, 0.8 l». */
export function useItemText() {
  const { t } = useTranslation();
  return (item: Pick<FitItem, "name" | "quantity" | "unit">) => `${item.name}, ${Number(item.quantity)} ${t(`warehouse.unit_short_${item.unit}`)}`;
}

/** The list «Fit by model» of the catalogs; `q` — the search of the section, by everything written
 * about a model. */
export function Fits({ q }: { q: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const query = useServiceFits();
  const itemText = useItemText();
  const may = can("service.catalog");
  const vehicles = useVehicles(may && can("vehicle.view"));
  const [shown, setShown] = useState<{ fit?: ServiceFit; first?: FitDraft } | null>(null);
  const all = query.data?.fits ?? [];
  const wanted = q.trim().toLowerCase();
  const listed = all.filter((fit) => !wanted || fitText(fit, t).includes(wanted));
  const without = query.data && !wanted ? modelsWithout(vehicles.data?.vehicles ?? [], all) : [];
  return (
    <>
      {may && query.data ? (
        <InSubBar end>
          <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
            <button type="button" className="secondary" onClick={() => setShown({ first: NEW })}>
              {t("fit.new_model")}
            </button>
          </div>
        </InSubBar>
      ) : null}
      {query.isLoading ? <Loading /> : null}
      {query.data && all.length === 0 ? <p className="muted">{t("fit.hint")}</p> : null}
      {all.length && listed.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {without.length ? (
        <section className="card" data-testid="fit-without">
          <h2>{t("fit.own_models")}</h2>
          <div className="work-sets">
            {without.slice(0, OFFERED).map((m) => (
              <button key={`${m.vehicle_type}/${fitName(m)}`} type="button" className="toggle" onClick={() => setShown({ first: m })}>
                + {fitName(m)} <span className="muted">· {m.count}</span>
              </button>
            ))}
            {without.length > OFFERED ? <span className="muted small">{t("fit.more_models", { n: without.length - OFFERED })}</span> : null}
          </div>
        </section>
      ) : null}
      {listed.length ? (
        <section className="card" data-testid="fits">
          {listed.map((fit) => (
            <div key={fit.id} className="list-link catalog-row" data-testid="fit">
              <div>
                <strong>{fitName(fit)}</strong> <span className="muted small">{fitTerms(fit, t)}</span>{" "}
                {fit.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
                <ul className="set-lines small">
                  {fit.lines.map((line) => (
                    <li key={line.kind || line.name}>
                      {lineName(line, t)}
                      <span className="muted">
                        {": "}
                        {[line.note, line.items.map(itemText).join("; ")].filter(Boolean).join(" — ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              {may ? (
                <IconButton icon="edit" label={`${t("common.edit")}: ${[fitName(fit), fitTerms(fit, t)].filter(Boolean).join(", ")}`} onClick={() => setShown({ fit })} />
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      {shown && query.data ? <FitWindow {...shown} kinds={query.data.kinds} onClose={() => setShown(null)} /> : null}
    </>
  );
}

type LineForm = FitLine & { key: number };

/** The things an entry usually says of; a new one begins with them, the empty ones are not kept. */
const USUAL = ["engine_oil", "oil_filter", "air_filter", "spark_plugs", "brake_pads_front", "brake_pads_rear", "tyre_pressure"];

const isEmpty = (line: FitLine) => !line.note.trim() && line.items.length === 0;

const number = (value: string) => value.trim().replace(",", ".");

/** `fit` — the entry that is changed; `lines` — what it is opened with instead of its own lines. */
export function FitWindow({
  fit,
  first,
  lines: given,
  kinds,
  onClose,
}: {
  fit?: ServiceFit;
  first?: FitDraft;
  lines?: FitLine[];
  kinds: FitKind[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const start: FitDraft = fit ?? first ?? NEW;
  const text = (value: number | null | undefined) => (value ? String(value) : "");
  const [model, setModel] = useState<ModelName>({ vehicle_type: start.vehicle_type, make: start.make, model: start.model });
  const [from, setFrom] = useState(text(start.year_from));
  const [to, setTo] = useState(text(start.year_to));
  const [volume, setVolume] = useState(text(start.engine_volume_cc));
  const [lines, setLines] = useState<LineForm[]>(() => {
    const known = given ?? start.lines ?? [];
    const usual = USUAL.filter((kind) => !fit && !known.some((line) => line.kind === kind)).map((kind): FitLine => ({ kind, name: "", note: "", items: [] }));
    return [...known, ...usual].map((line, key) => ({
      ...line,
      items: line.items.map((i) => ({ ...i, quantity: String(Number(i.quantity)) })),
      key,
    }));
  });
  const base = `/c/${company.public_id}/service/fits`;
  const save = useCommand<Record<string, unknown>, unknown>(fit ? `${base}/${fit.id}` : base, fit ? "PATCH" : "POST");
  const archive = useCommand<Record<string, unknown>, unknown>(`${base}/${fit?.id ?? ""}/${fit?.state === "archived" ? "restore" : "archive"}`);
  const options = useApi<{ vehicle_types: string[]; catalog_types: string[] }>(["vehicle-options"], "/catalog/vehicle-options");
  const inCatalog = options.data?.catalog_types.includes(model.vehicle_type) ?? false;
  const makes = useApi<{ makes: CatalogMake[] }>(["vehicle-makes", model.vehicle_type], `/catalog/vehicle-makes?type=${model.vehicle_type}`, inCatalog);
  const make = inCatalog ? makes.data?.makes.find((m) => nameKey(m.name) === nameKey(model.make)) : undefined;
  const models = useApi<{ models: CatalogModel[] }>(
    ["vehicle-models", make?.code ?? ""],
    `/catalog/vehicle-makes/${encodeURIComponent(make?.code ?? "")}/models`,
    Boolean(make),
  );
  const kept = lines.filter((line) => !isEmpty(line));
  const ready =
    Boolean(nameKey(model.make) && nameKey(model.model)) &&
    kept.length > 0 &&
    kept.every((line) => (line.kind || line.name.trim()) && line.items.every((i) => Number(number(i.quantity)) > 0));
  const change = (key: number, changes: Partial<FitLine>) => setLines(lines.map((line) => (line.key === key ? { ...line, ...changes } : line)));

  async function done(result: unknown) {
    if (result === null) return;
    await Promise.all(["service-fits", "service-operation-fit"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const whole = (value: string) => (value.trim() ? Number(value) : null);
    await done(
      await save.run({
        ...model,
        year_from: whole(from),
        year_to: whole(to),
        engine_volume_cc: whole(volume),
        lines: kept.map((line) => ({
          kind: line.kind,
          name: line.kind ? "" : line.name,
          note: line.note,
          items: line.items.map((i) => ({ item_id: i.item_id, quantity: number(i.quantity) })),
        })),
        ...(fit ? { expected_version: fit.version } : {}),
      }),
    );
  }

  return (
    <Modal roomy title={fit ? t("fit.edit_model") : t("fit.new_model")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Field label={t("vehicles.vehicle_type")}>
            <select value={model.vehicle_type} onChange={(e) => setModel({ ...model, vehicle_type: e.target.value })}>
              <option value="">{t("fit.any_type")}</option>
              {(options.data?.vehicle_types ?? []).map((code) => (
                <option key={code} value={code}>
                  {t(`vehicles.type_${code}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("vehicles.make")}>
            <input list={inCatalog ? "fit-makes" : undefined} maxLength={100} value={model.make} onChange={(e) => setModel({ ...model, make: e.target.value })} />
            {inCatalog ? (
              <datalist id="fit-makes">
                {(makes.data?.makes ?? []).map((m) => (
                  <option key={m.code} value={m.name}>
                    {i18n.language === "ru" && m.name_cyrillic ? m.name_cyrillic : m.name}
                  </option>
                ))}
              </datalist>
            ) : null}
          </Field>
          <Field label={t("vehicles.model")}>
            <input list={make ? "fit-models" : undefined} maxLength={150} value={model.model} onChange={(e) => setModel({ ...model, model: e.target.value })} />
            {make ? (
              <datalist id="fit-models">
                {(models.data?.models ?? []).map((m) => (
                  <option key={m.code} value={m.name} />
                ))}
              </datalist>
            ) : null}
          </Field>
        </div>
        <div className="row">
          <Field label={t("fit.year_from")}>
            <input type="number" inputMode="numeric" min={1886} max={2100} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t("fit.year_to")}>
            <input type="number" inputMode="numeric" min={1886} max={2100} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label={t("vehicles.engine_volume_cc")}>
            <input type="number" inputMode="numeric" min={1} max={99999} value={volume} onChange={(e) => setVolume(e.target.value)} />
          </Field>
        </div>
        <p className="muted small">{t("fit.terms_hint")}</p>
        {lines.map((line) => (
          <LineFields
            key={line.key}
            line={line}
            kinds={kinds.filter((k) => k.code === line.kind || !lines.some((x) => x.kind === k.code))}
            onChange={(changes) => change(line.key, changes)}
            onRemove={() => setLines(lines.filter((x) => x.key !== line.key))}
          />
        ))}
        <button
          type="button"
          className="link small set-add-part"
          onClick={() => setLines([...lines, { key: Math.max(-1, ...lines.map((x) => x.key)) + 1, kind: "", name: "", note: "", items: [] }])}
        >
          + {t("fit.add_line")}
        </button>
        <p className="muted small">{t("fit.empty_lines")}</p>
        <ErrorMessage error={save.error ?? archive.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !ready}>
            {t("common.save")}
          </button>
          {fit ? (
            <button
              type="button"
              className="secondary"
              disabled={archive.pending}
              onClick={async () => done(await archive.run({ expected_version: fit.version }))}
            >
              {fit.state === "archived" ? t("service.restore") : t("service.archive")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

/** One thing of a model: what it is, how it is described and the items that suit. */
function LineFields({
  line,
  kinds,
  onChange,
  onRemove,
}: {
  line: LineForm;
  kinds: FitKind[];
  onChange: (changes: Partial<FitLine>) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const [picking, setPicking] = useState(false);
  const name = lineName(line, t) || t("fit.other");
  // Beside the note while the line has no item, so that the empty lines stay short.
  const add =
    can("warehouse.view") && !picking ? (
      <button type="button" className="link small set-add-part" aria-label={`${t("fit.add_item")}: ${name}`} onClick={() => setPicking(true)}>
        + {line.items.length ? t("fit.add_other_item") : t("fit.add_item")}
      </button>
    ) : null;
  return (
    <fieldset className="fit-line" aria-label={name} data-testid="fit-line">
      <div className="fit-line-head">
        <select aria-label={t("fit.what")} value={line.kind} onChange={(e) => onChange({ kind: e.target.value })}>
          {kinds.map((k) => (
            <option key={k.code} value={k.code}>
              {t(`fit.kind_${k.code}`)}
            </option>
          ))}
          <option value="">{t("fit.other")}</option>
        </select>
        {line.kind ? null : (
          <input aria-label={t("fit.other_name")} placeholder={t("fit.other_name")} maxLength={100} value={line.name} onChange={(e) => onChange({ name: e.target.value })} />
        )}
        <input
          aria-label={`${name}: ${t("fit.note")}`}
          placeholder={t([`fit.example_${line.kind || "other"}`, "fit.note"])}
          maxLength={200}
          value={line.note}
          onChange={(e) => onChange({ note: e.target.value })}
        />
        {line.items.length ? null : add}
        <button type="button" className="link small" aria-label={`${t("fit.remove_line")}: ${name}`} onClick={onRemove}>
          {t("receipts.remove_line")}
        </button>
      </div>
      {line.items.map((item) => {
        const unit = t(`warehouse.unit_short_${item.unit}`);
        const others = line.items.filter((x) => x.item_id !== item.item_id);
        return (
          <div key={item.item_id} className="set-part small">
            <span>
              {item.name} {item.active ? null : <span className="badge">{t("tariffs.archived")}</span>}
            </span>
            <span className="set-part-quantity">
              <input
                inputMode="decimal"
                aria-label={`${item.name}, ${unit}`}
                value={item.quantity}
                onChange={(e) => onChange({ items: line.items.map((x) => (x.item_id === item.item_id ? { ...x, quantity: e.target.value } : x)) })}
              />{" "}
              {unit}
            </span>
            <button type="button" className="link" aria-label={`${t("receipts.remove_line")}: ${item.name}`} onClick={() => onChange({ items: others })}>
              {t("receipts.remove_line")}
            </button>
          </div>
        );
      })}
      {line.items.length ? add : null}
      {picking ? (
        <ItemPicker
          onPick={({ id, name: itemName, unit, accounting }) => {
            setPicking(false);
            if (line.items.some((x) => x.item_id === id)) return;
            onChange({
              items: [...line.items, { item_id: id, name: itemName, unit, individual: accounting === "individual", active: true, quantity: "1" }],
            });
          }}
        />
      ) : null}
    </fieldset>
  );
}
