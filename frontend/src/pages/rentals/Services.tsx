import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";

import { api, type ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type {
  Client,
  EquipmentChoice,
  EquipmentUnit,
  ExtraService,
  Order,
  Rental,
  ServiceChoice,
  ServiceLine,
} from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { CardWindow, LinkWindows } from "../../components/CardWindow";
import { Card, ErrorMessage, Field, IconButton, Info, Loading, UnconfiguredConfirm } from "../../components/ui";
import { OrderOffer, useOrderOffer } from "../orders/CancelWith";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { TagsLine } from "../tags/Tags";
import { currencies, formatMoment, fromLocalInput, toLocalInput, zoneShort } from "../../time";
import { clientName } from "../clients/ClientsPage";
import { useLocations } from "../settings/LocationsPage";
import { unitShort, useTariffs } from "../tariffs/TariffsPage";
import { useVehicles } from "../vehicles/VehiclesPage";
import { MomentField } from "../../components/MomentField";

type Priced = Pick<ExtraService, "pricing" | "unit" | "price" | "currency">;

/** «100 THB once», «50 THB per piece», «100 THB per day» (decision Т7). */
export function serviceTerms(service: Priced, t: TFunction) {
  const values = { price: Number(service.price), currency: service.currency, unit: unitShort(service.unit, t) };
  return t(`services.terms_${service.pricing}`, values);
}

/** The catalog of services lives in the rental section now (decision of 11.11.2026). */
export function ExtraServicesPage() {
  const company = useCompany();
  return <Navigate to={companyPath(company, "/rentals?tab=catalog")} replace />;
}

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** «AST-… · Child seat · SN 123». */
export function unitLabel(unit: EquipmentUnit) {
  return [unit.public_id, unit.item_name, unit.serial_number].filter(Boolean).join(" · ");
}

/** The warehouse units to attach to a service with equipment (§ 13.4.7): the units of the
 * company lying in its storages, by location, and the ones already attached wherever they are
 * now. Existing units are ticked; nothing is copied. */
export function EquipmentPicker({
  value,
  attached = [],
  onChange,
}: {
  value: string[];
  attached?: EquipmentUnit[];
  onChange: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const stock = useApi<{ units: EquipmentUnit[] }>(
    ["equipment-units", company.public_id],
    `/c/${company.public_id}/extra-services/equipment-units`,
  );
  const known = new Set(attached.map((u) => u.id));
  const units = [...attached, ...(stock.data?.units ?? []).filter((u) => !known.has(u.id))];
  const places = [...new Set(units.map((u) => u.location_name))].sort((a, b) => a.localeCompare(b));
  return (
    <div className="stack">
      {stock.isLoading ? <Loading /> : null}
      <ErrorMessage error={stock.error as ApiError | null} />
      {!stock.isLoading && units.length === 0 ? <p className="muted">{t("services.units_none")}</p> : null}
      {places.map((place) => (
        <div key={place} className="small">
          <strong>{place}</strong>
          {units
            .filter((u) => u.location_name === place)
            .map((u) => (
              <label key={u.id} style={{ display: "block", marginLeft: 12 }}>
                <input type="checkbox" checked={value.includes(u.id)} onChange={() => onChange(toggle(value, u.id))} />{" "}
                {unitLabel(u)}
                {u.state !== "in_stock" ? <span className="muted"> · {t("services.unit_reason_not_in_stock")}</span> : null}
              </label>
            ))}
        </div>
      ))}
      <p className="muted small">{t("services.units_hint")}</p>
    </div>
  );
}

/** Name, pricing, price and currency, applicability: the whole company or locations, and an
 * optional limit by vehicles and tariffs (decision У3). Pricing, unit and currency stay fixed. */
function ServiceForm({ service }: { service?: ExtraService }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const locations = useLocations();
  const vehicles = useVehicles();
  const tariffs = useTariffs();
  const [name, setName] = useState(service?.name ?? "");
  const [pricing, setPricing] = useState<ExtraService["pricing"]>(service?.pricing ?? "once");
  const [unit, setUnit] = useState<string>(service?.unit ?? "day");
  const [price, setPrice] = useState(service ? String(Number(service.price)) : "");
  const [currency, setCurrency] = useState(service?.currency ?? company.main_currency ?? "");
  const [scope, setScope] = useState<string[] | "all">(service && !service.all_locations ? service.locations : "all");
  const [vehicleIds, setVehicleIds] = useState<string[]>(service?.vehicles ?? []);
  const [tariffIds, setTariffIds] = useState<string[]>(service?.tariffs ?? []);
  const [assetIds, setAssetIds] = useState<string[]>(service?.assets ?? []);
  const [saved, setSaved] = useState(false);
  const save = useCommand<Record<string, unknown>, { service: ExtraService }>(
    service ? `/c/${company.public_id}/extra-services/${service.id}` : `/c/${company.public_id}/extra-services`,
    service ? "PATCH" : "POST",
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const body: Record<string, unknown> = {
      name,
      price: price.trim().replace(",", "."),
      locations: scope,
      vehicles: vehicleIds,
      tariffs: tariffIds,
    };
    if (service?.with_equipment) body.assets = assetIds;
    if (service) body.expected_version = service.version;
    else {
      body.pricing = pricing;
      if (pricing === "time") body.unit = unit;
      if (currency) body.currency = currency;
    }
    const result = await save.run(body);
    if (result) {
      setSaved(true);
      if (!service) {
        setName("");
        setPrice("");
      }
      await queryClient.invalidateQueries({ queryKey: ["extra-services", company.public_id] });
      await queryClient.invalidateQueries({ queryKey: ["extra-service", company.public_id] });
    }
  }

  return (
    <Card title={service ? t("services.edit_title") : t("services.create_title")}>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Field label={t("tariffs.name")}>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("services.pricing")} hint={service ? t("services.pricing_fixed") : undefined}>
            <select value={pricing} disabled={Boolean(service)} onChange={(e) => setPricing(e.target.value as ExtraService["pricing"])}>
              {(["once", "quantity", "time"] as const).map((p) => (
                <option key={p} value={p}>
                  {t(`services.pricing_${p}`)}
                </option>
              ))}
            </select>
          </Field>
          {pricing === "time" ? (
            <Field label={t("tariffs.unit")}>
              <select value={unit} disabled={Boolean(service)} onChange={(e) => setUnit(e.target.value)}>
                {(["minute", "hour", "day", "month"] as const).map((u) => (
                  <option key={u} value={u}>
                    {t(`services.unit_${u}`)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label={t(`services.price_${pricing}`)}>
            <input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field label={t("cash.currency")} hint={service ? t("tariffs.currency_fixed") : t("services.currency_hint")}>
            <select value={currency} disabled={Boolean(service)} onChange={(e) => setCurrency(e.target.value)}>
              <option value="">—</option>
              {currencies().map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="small">
          {t("tariffs.availability")}:{" "}
          <label>
            <input type="checkbox" checked={scope === "all"} onChange={() => setScope(scope === "all" ? [] : "all")} />{" "}
            {t("rights.whole_company")}
          </label>
          {scope !== "all"
            ? (locations.data?.locations ?? []).map((location) => (
                <label key={location.id} style={{ marginLeft: 12 }}>
                  <input type="checkbox" checked={scope.includes(location.id)} onChange={() => setScope(toggle(scope, location.id))} />{" "}
                  {location.name}
                </label>
              ))
            : null}
        </div>
        <div className="small">
          {t("services.only_vehicles")}:{" "}
          {(vehicles.data?.vehicles ?? []).map((v) => (
            <label key={v.id} style={{ marginLeft: 12 }}>
              <input type="checkbox" checked={vehicleIds.includes(v.id)} onChange={() => setVehicleIds(toggle(vehicleIds, v.id))} />{" "}
              {v.name}
            </label>
          ))}
        </div>
        <div className="small">
          {t("services.only_tariffs")}:{" "}
          {(tariffs.data?.tariffs ?? []).map((x) => (
            <label key={x.id} style={{ marginLeft: 12 }}>
              <input type="checkbox" checked={tariffIds.includes(x.id)} onChange={() => setTariffIds(toggle(tariffIds, x.id))} />{" "}
              {x.name}
            </label>
          ))}
        </div>
        <p className="muted small">{t("services.scope_hint")}</p>
        {service?.with_equipment ? (
          <>
            <h3>{t("services.units_title")}</h3>
            <EquipmentPicker value={assetIds} attached={service.equipment} onChange={setAssetIds} />
          </>
        ) : null}
        <ErrorMessage error={save.error} />
        {saved ? <div className="alert ok">{t("common.saved")}</div> : null}
        <div className="actions">
          <button type="submit" disabled={!name.trim() || !price.trim() || save.pending}>
            {service ? t("common.save") : t("services.create")}
          </button>
        </div>
      </form>
    </Card>
  );
}

/** One service of the catalog: change, archive or restore. */
export function ExtraServicePage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const service = useApi<{ service: ExtraService }>(
    ["extra-service", company.public_id, id],
    `/c/${company.public_id}/extra-services/${id}`,
  );
  const archive = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/extra-services/${id}/archive`);
  const restore = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/extra-services/${id}/restore`);
  const data = service.data?.service;
  if (!data) {
    return <div className="page">{service.isLoading ? <Loading /> : <ErrorMessage error={service.error as ApiError} />}</div>;
  }
  const command = data.state === "active" ? archive : restore;

  return (
    <div className="page">
      <p>
        <Link to={companyPath(company, "/rentals?tab=catalog")}>← {t("rentals.tab_catalog")}</Link>
      </p>
      <h1>
        {data.name} {data.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
      </h1>
      <p className="muted">
        {serviceTerms(data, t)}
        {data.with_equipment ? ` · ${t("services.with_equipment_badge")}` : ""}
      </p>
      {data.with_equipment && !can("tariff.edit") ? (
        <Card title={t("services.units_title")}>
          {data.equipment.length === 0 ? <p className="muted">{t("services.units_none_attached")}</p> : null}
          <ul>
            {data.equipment.map((u) => (
              <li key={u.id}>
                {unitLabel(u)} <span className="muted small">· {u.location_name}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {can("tariff.edit") ? <ServiceForm key={data.version} service={data} /> : null}
      {can("tariff.archive") ? (
        <div className="actions">
          <ErrorMessage error={command.error} />
          <UnconfiguredConfirm
            error={archive.error}
            pending={archive.pending}
            onConfirm={() =>
              void archive.run({ expected_version: data.version, confirm_unconfigured: true }).then(async (r) => {
                if (r) await queryClient.invalidateQueries({ queryKey: ["extra-service", company.public_id] });
              })
            }
          />
          <button
            type="button"
            className="secondary"
            disabled={command.pending}
            onClick={async () => {
              if (await command.run({ expected_version: data.version })) {
                await queryClient.invalidateQueries({ queryKey: ["extra-service", company.public_id] });
                await queryClient.invalidateQueries({ queryKey: ["extra-services", company.public_id] });
              }
            }}
          >
            {data.state === "active" ? t("tariffs.archive") : t("tariffs.restore")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// --- Lines ----------------------------------------------------------------------------------------

type LineProps = { line: ServiceLine; onDone: () => Promise<void> };

/** The amount and how it is counted: units of the period after free time for a time service. */
function lineAmount(line: ServiceLine, t: TFunction) {
  const c = line.calculation;
  if (!c) return "—";
  const parts = [`${c.amount} ${c.currency}`];
  if (line.pricing === "time" && c.units !== null) parts.push(`${c.units} ${unitShort(line.unit, t)}`);
  if (c.free_minutes) parts.push(t("charges.free_minutes", { value: c.free_minutes }));
  if (c.kind !== "fixed" && c.kind !== "cancelled") parts.push(t(`services.kind_${c.kind}`));
  return parts.join(" · ");
}

function useLineCommand(line: ServiceLine, action: string) {
  const company = useCompany();
  return useCommand<Record<string, unknown>, { line: ServiceLine }>(`/c/${company.public_id}/service-lines/${line.id}/${action}`);
}

/** Settings of one line: quantity; the own period, start, completion and cancellation of a
 * standalone service (§ 13.4.11); unlinking (§ 13.4.9); free time of a time service (§ 13.4.6). */
function LineSettings({ line, onDone, terms = false }: LineProps & { terms?: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const zone = line.time_zone;
  const linked = Boolean(line.rental_id);
  const equipment = line.equipment !== null;
  const locations = useLocations();
  const [returnPlace, setReturnPlace] = useState(line.location_id ?? "");
  // A completed standalone service still opens its settings: it may be cancelled as made by
  // mistake (decision of 11.11.2026).
  const editable =
    (linked ? can("rental.issue") : can("order.edit")) && (!line.finished || (!linked && line.state === "completed"));
  const closed = line.state === "completed" || line.state === "cancelled";
  const [quantity, setQuantity] = useState(String(line.quantity ?? ""));
  const [start, setStart] = useState(line.period?.start ? toLocalInput(new Date(line.period.start), zone) : "");
  const [end, setEnd] = useState(line.period?.end ? toLocalInput(new Date(line.period.end), zone) : "");
  const [reason, setReason] = useState("");
  const change = useCommand<Record<string, unknown>, { line: ServiceLine }>(
    `/c/${company.public_id}/service-lines/${line.id}`,
    "PATCH",
  );
  const startCmd = useLineCommand(line, "start");
  const completeCmd = useLineCommand(line, "complete");
  const cancelCmd = useLineCommand(line, "cancel");
  const unlinkCmd = useLineCommand(line, "unlink");
  // A standalone service that is the only position of its order: the order is offered to be
  // cancelled with it (decision of 16.11.2026).
  const offer = useOrderOffer(linked || terms ? null : line.order_id, [line.id]);
  const [orderLeft, setOrderLeft] = useState(false);
  if (!editable) return null;

  async function run(command: ReturnType<typeof useLineCommand>, body: Record<string, unknown> = {}) {
    if (await command.run({ expected_version: line.version, ...body })) await onDone();
  }

  async function cancelLine() {
    if (!(await cancelCmd.run({ expected_version: line.version, reason }))) return;
    if (offer.wanted && !(await offer.cancel(reason))) {
      // The service is cancelled, the order is not: said before the page is read again.
      setOrderLeft(true);
      return;
    }
    await onDone();
  }

  if (orderLeft) {
    return (
      <div className="stack">
        <p className="alert warn">{t("orders.cancel_with_failed", { number: offer.number })}</p>
        <ErrorMessage error={offer.error} />
        <div className="actions">
          <button type="button" className="secondary" onClick={() => void onDone()}>
            {t("common.close")}
          </button>
        </div>
      </div>
    );
  }

  const canChange = linked ? line.state !== "cancelled" : !closed;
  // Equipment handed out is priced by the actual time: its booked period no longer changes.
  const own = !linked && line.pricing === "time" && !closed && !(equipment && line.state === "started");
  return (
    <div className="stack">
      {(line.pricing === "quantity" && canChange) || own ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const body: Record<string, unknown> = {};
            if (line.pricing === "quantity") body.quantity = Number(quantity);
            if (own) {
              body.period_start = fromLocalInput(start, zone);
              body.period_end = fromLocalInput(end, zone);
            }
            void run(change, body);
          }}
        >
          <div className="row">
            {line.pricing === "quantity" ? (
              <Field label={t("services.quantity")}>
                <input value={quantity} inputMode="numeric" onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
              </Field>
            ) : null}
            {own ? (
              <>
                <Field label={t("services.period_start")} hint={zoneShort(zone)} hintTitle={zone}>
                  <MomentField value={start} onChange={setStart} />
                </Field>
                <Field label={t("services.period_end")} hint={zoneShort(zone)} hintTitle={zone}>
                  <MomentField value={end} onChange={setEnd} />
                </Field>
              </>
            ) : null}
          </div>
          <ErrorMessage error={change.error} />
          <div className="actions">
            <button type="submit" disabled={change.pending}>
              {t("common.save")}
            </button>
          </div>
        </form>
      ) : null}
      <div className="actions">
        {!linked && line.state === "planned" ? (
          <button type="button" disabled={startCmd.pending} onClick={() => void run(startCmd)}>
            {equipment ? t("services.hand_out") : t("services.start")}
          </button>
        ) : null}
        {!linked && line.state === "started" && equipment ? (
          <Field label={t("services.return_location")}>
            <select value={returnPlace} onChange={(e) => setReturnPlace(e.target.value)}>
              {(locations.data?.locations ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {!linked && line.state === "started" ? (
          <button
            type="button"
            disabled={completeCmd.pending}
            onClick={() => void run(completeCmd, equipment && returnPlace ? { location_id: returnPlace } : {})}
          >
            {equipment ? t("services.accept_return") : t("services.complete")}
          </button>
        ) : null}
        {linked && line.state !== "cancelled" && !terms ? (
          <button type="button" className="secondary" disabled={unlinkCmd.pending} onClick={() => void run(unlinkCmd)}>
            {t("services.unlink")}
          </button>
        ) : null}
      </div>
      {linked && !terms ? <p className="muted small">{t("services.unlink_hint")}</p> : null}
      {!linked && !equipment && line.pricing === "time" && !closed ? (
        <p className="muted small">{t("services.auto_hint")}</p>
      ) : null}
      <ErrorMessage error={startCmd.error ?? completeCmd.error ?? unlinkCmd.error} />
      {/* A booked service is cancelled; a started or completed standalone one is annulled the
          same way (decision of 11.11.2026). Equipment that is out is returned first. */}
      {!terms && (line.state === "planned" || (!linked && line.state !== "cancelled" && !(equipment && line.state === "started"))) ? (
        <div className="row" style={{ alignItems: "flex-end" }}>
          <Field label={t("charges.cancel_reason")}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button type="button" className="danger" disabled={cancelCmd.pending || offer.pending || !reason.trim()} onClick={() => void cancelLine()}>
            {t("services.cancel")}
          </button>
        </div>
      ) : null}
      {!terms && (line.state === "planned" || (!linked && line.state !== "cancelled" && !(equipment && line.state === "started"))) ? (
        <OrderOffer offer={offer} />
      ) : null}
      <ErrorMessage error={cancelCmd.error} />
      {line.pricing === "time" && canChange && (!linked || line.state !== "planned") ? <LineFreeTime line={line} onDone={onDone} /> : null}
    </div>
  );
}

/** Free time of a time service, entered by hand by the rules of the rental's (§ 13.4.6). */
function LineFreeTime({ line, onDone }: LineProps) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const zone = line.time_zone;
  const when = (value: string) => formatMoment(value, zone, i18n.language);
  const base = `/c/${company.public_id}/service-lines/${line.id}/free-time`;
  const [start, setStart] = useState(line.period?.start ? toLocalInput(new Date(line.period.start), zone) : "");
  const [units, setUnits] = useState("1");
  const add = useCommand<Record<string, unknown>, { line: ServiceLine }>(base);
  const remove = useCommand<{ id: string; expected_version: number }, { line: ServiceLine }>((body) => `${base}/${body.id}/remove`);
  const unit = unitShort(line.unit, t);
  return (
    <div className="stack">
      <h3>{t("charges.free_title")}</h3>
      {line.free_intervals.length === 0 ? <p className="muted small">{t("charges.no_free_time")}</p> : null}
      {line.free_intervals.map((item) => (
        <div key={item.id} className="row" style={{ alignItems: "center" }}>
          <span>
            {when(item.start)} — {when(item.end)}
            {item.comment ? ` · ${item.comment}` : ""}
          </span>
          <button
            type="button"
            className="secondary"
            disabled={remove.pending}
            onClick={() => void remove.run({ id: item.id, expected_version: line.version }).then((r) => (r ? onDone() : undefined))}
          >
            {t("charges.remove")}
          </button>
        </div>
      ))}
      <ErrorMessage error={remove.error} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void add
            .run({ start: fromLocalInput(start, zone), units: Number(units), comment: "", expected_version: line.version })
            .then((r) => (r ? onDone() : undefined));
        }}
      >
        <div className="row">
          <Field label={t("charges.free_start")} hint={zoneShort(zone)} hintTitle={zone}>
            <MomentField value={start} onChange={setStart} />
          </Field>
          <Field label={t("charges.free_units", { unit })}>
            <input value={units} inputMode="numeric" onChange={(e) => setUnits(e.target.value.replace(/\D/g, ""))} />
          </Field>
        </div>
        <ErrorMessage error={add.error} />
        <div className="actions">
          <button type="submit" className="secondary" disabled={add.pending || !start || !units}>
            {t("charges.add_free")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** One line: name, terms, quantity, period, state and amount; settings unfold on request. */
function LineView({ line, onDone, open, link }: LineProps & { open: boolean; link?: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const [shown, setShown] = useState(open);
  useEffect(() => setShown(open), [open]);
  const zone = line.time_zone;
  const when = (value: string | null) => formatMoment(value, zone, i18n.language);
  return (
    <div id={`service-${line.id}`} className="stack" style={{ borderTop: "1px solid var(--border, #ddd)", paddingTop: 8 }}>
      <div className="row" style={{ alignItems: "center" }}>
        <span style={line.state === "cancelled" ? { textDecoration: "line-through" } : undefined}>
          {link ? <Link to={link}>{line.name}</Link> : <strong>{line.name}</strong>} · {serviceTerms(line, t)}
          {line.quantity ? ` · ${t("services.quantity_value", { value: line.quantity })}` : ""}
          {line.equipment ? ` · ${unitLabel(line.equipment)}` : ""} · {t(`services.state_${line.state}`)}
        </span>
        <span>
          <strong>{lineAmount(line, t)}</strong>
        </span>
        <button type="button" className="secondary" onClick={() => setShown(!shown)}>
          {shown ? t("services.hide") : t("services.settings")}
        </button>
      </div>
      <div className="muted small">
        {line.rental_id ? (
          <Link to={companyPath(company, `/rentals/${line.rental_id}#service-${line.id}`)}>{t("services.linked")}</Link>
        ) : (
          t("services.standalone")
        )}
        {line.origin_rental_id && !line.rental_id ? (
          <>
            {" · "}
            <Link to={companyPath(company, `/rentals/${line.origin_rental_id}`)}>{t("services.was_linked")}</Link>
          </>
        ) : null}
        {line.period ? ` · ${when(line.period.start)} — ${line.period.end ? when(line.period.end) : t("services.open_end")}` : ""}
        {line.actual_start && !line.rental_id
          ? ` · ${t(line.equipment ? "services.handed_out_at" : "services.started_at", { when: when(line.actual_start) })}`
          : ""}
        {line.actual_end && !line.rental_id
          ? ` · ${t(line.equipment ? "services.returned_at" : "services.completed_at", { when: when(line.actual_end) })}`
          : ""}
        {line.cancelled_at ? ` · ${t("charges.cancelled", { reason: line.cancel_reason })}` : ""}
      </div>
      {/* Keyed by the version: the fields start from the saved values after each change. */}
      {shown ? <LineSettings key={line.version} line={line} onDone={onDone} /> : null}
    </div>
  );
}

/** A service in the card of a rental or a booking (decision of 16.11.2026): one line with its
 * amount and small marks — the pencil for its quantity or free time, the chain to break the
 * link with the rental, the cross to cancel; each asks before it acts. */
function RentalLine({ line, onDone, open }: LineProps & { open: boolean }) {
  const { t } = useTranslation();
  const can = useCan();
  const [mode, setMode] = useState<"" | "terms" | "unlink" | "cancel">(open ? "terms" : "");
  const [reason, setReason] = useState("");
  const unlinkCmd = useLineCommand(line, "unlink");
  const cancelCmd = useLineCommand(line, "cancel");
  const editable = can("rental.issue") && !line.finished;
  // What the pencil opens: the quantity, or the free time of a time service already started.
  const hasTerms = line.pricing === "quantity" || (line.pricing === "time" && line.state !== "planned");
  const flip = (next: typeof mode) => setMode(mode === next ? "" : next);

  async function run(command: ReturnType<typeof useLineCommand>, body: Record<string, unknown> = {}) {
    if (await command.run({ expected_version: line.version, ...body })) {
      setMode("");
      await onDone();
    }
  }

  return (
    <div id={`service-${line.id}`} className="stack service-line">
      <div className="service-row">
        <span>
          <strong>{line.name}</strong> · {serviceTerms(line, t)}
          {line.quantity ? ` · ${t("services.quantity_value", { value: line.quantity })}` : ""}
          {line.equipment ? ` · ${unitLabel(line.equipment)}` : ""}
          {line.state !== "planned" ? ` · ${t(`services.state_${line.state}`)}` : ""}
        </span>
        <strong>{lineAmount(line, t)}</strong>
        {editable ? (
          <span className="row-actions">
            {hasTerms ? <IconButton icon="edit" label={t("common.edit")} onClick={() => flip("terms")} /> : null}
            <IconButton icon="unlink" label={t("services.unlink")} onClick={() => flip("unlink")} />
            {line.state === "planned" ? (
              <IconButton icon="close" label={t("services.cancel")} onClick={() => flip("cancel")} />
            ) : null}
          </span>
        ) : null}
      </div>
      {mode === "terms" ? <LineSettings key={line.version} line={line} onDone={onDone} terms /> : null}
      {mode === "unlink" ? (
        <div className="stack">
          <p>
            {t("services.unlink_ask")}
            <Info text={t("services.unlink_hint")} />
          </p>
          <ErrorMessage error={unlinkCmd.error} />
          <div className="actions" style={{ marginTop: 0 }}>
            <button type="button" disabled={unlinkCmd.pending} onClick={() => void run(unlinkCmd)}>
              {t("services.unlink_confirm")}
            </button>
            <button type="button" className="secondary" onClick={() => setMode("")}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : null}
      {mode === "cancel" ? (
        <div className="stack">
          <Field label={t("services.cancel_reason_ask")}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorMessage error={cancelCmd.error} />
          <div className="actions" style={{ marginTop: 0 }}>
            <button type="button" className="danger" disabled={cancelCmd.pending || !reason.trim()} onClick={() => void run(cancelCmd, { reason })}>
              {t("common.confirm")}
            </button>
            <button type="button" className="secondary" onClick={() => setMode("")}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Services of the rental card (§ 13.4.5): only the active ones linked with it (decision of
 * 16.11.2026) — a cancelled or an unlinked service is seen in the order. A new one is added by
 * the button «Add», which opens the choice. */
export function RentalServices({ rental, onDone }: { rental: Rental; onDone: (next?: Rental) => Promise<void> }) {
  const { t } = useTranslation();
  const can = useCan();
  const hash = useLocation().hash;
  const [adding, setAdding] = useState(false);
  const lines = (rental.services ?? []).filter((line) => line.rental_id === rental.id && line.state !== "cancelled");
  const open = ["booked", "active", "returned"].includes(rental.state) && !rental.formalization.completed_at;
  return (
    <div className="stack">
      {lines.length === 0 ? <p className="muted">{t("services.no_lines")}</p> : null}
      {lines.map((line) => (
        <RentalLine key={line.id} line={line} onDone={() => onDone()} open={hash === `#service-${line.id}`} />
      ))}
      {open && can("rental.issue") && !adding ? (
        // At the right edge and of the main colour: it adds a new service, it is not an action
        // with the service above it (decision of 16.11.2026).
        <div className="actions end">
          <button type="button" onClick={() => setAdding(true)}>
            {t("services.add")}
          </button>
        </div>
      ) : null}
      {open && can("rental.issue") && adding ? (
        <AddLinked
          rental={rental}
          onClose={() => setAdding(false)}
          onDone={async (next) => {
            setAdding(false);
            await onDone(next);
          }}
        />
      ) : null}
    </div>
  );
}

function AddLinked({
  rental,
  onDone,
  onClose,
}: {
  rental: Rental;
  onDone: (next?: Rental) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const choices = useApi<{ services: ServiceChoice[] }>(
    ["service-choices", company.public_id, rental.id, rental.version],
    `/c/${company.public_id}/extra-services/applicable?rental_id=${rental.id}`,
  );
  const [serviceId, setServiceId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const add = useCommand<Record<string, unknown>, { rental: Rental }>(`/c/${company.public_id}/rentals/${rental.id}/services`);
  const chosen = choices.data?.services.find((s) => s.id === serviceId);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, unknown> = { service_id: serviceId, expected_version: rental.version };
    if (chosen?.pricing === "quantity") body.quantity = Number(quantity);
    const result = await add.run(body);
    if (result) {
      setServiceId("");
      await onDone(result.rental);
    }
  }

  if (choices.data && choices.data.services.length === 0) {
    return (
      <div className="stack">
        <p className="muted small">{t("services.none_applicable")}</p>
        <div className="actions" style={{ marginTop: 0 }}>
          <button type="button" className="secondary" onClick={onClose}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={submit}>
      <div className="row compact">
        <div className="w-wide">
          <Field label={t("services.service")}>
            <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              <option value="">—</option>
              {(choices.data?.services ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {serviceTerms(s, t)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {chosen?.pricing === "quantity" ? (
          <div className="w-short">
            <Field label={t("services.quantity")}>
              <input value={quantity} inputMode="numeric" onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
            </Field>
          </div>
        ) : null}
      </div>
      <ErrorMessage error={add.error} />
      <div className="actions">
        <button type="submit" disabled={add.pending || !serviceId}>
          {t("services.add")}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <Info text={t("services.linked_hint")} />
      </div>
    </form>
  );
}

/** Fields of a standalone service: location of the service, the service, its quantity or period. */
function StandaloneFields({
  onSubmit,
  pending,
  error,
  disabled,
}: {
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
  pending: boolean;
  error: ApiError | null;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const [locationId, setLocationId] = useState("");
  const location = (locations.data?.locations ?? []).find((l) => l.id === locationId);
  const zone = location?.timezone ?? company.timezone ?? "UTC";
  const choices = useApi<{ services: ServiceChoice[] }>(
    ["service-choices", company.public_id, locationId],
    `/c/${company.public_id}/extra-services/applicable?location_id=${locationId}`,
    Boolean(locationId),
  );
  const [serviceId, setServiceId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [start, setStart] = useState(() => toLocalInput(new Date(), zone));
  const [end, setEnd] = useState("");
  const [assetId, setAssetId] = useState("");
  const chosen = choices.data?.services.find((s) => s.id === serviceId);
  // The units of a service with equipment for this location and period (§ 13.4.7): a time
  // service is asked once its period is entered.
  const timed = chosen?.pricing === "time";
  const periodQuery =
    timed && start && end
      ? `&period_start=${encodeURIComponent(fromLocalInput(start, zone))}&period_end=${encodeURIComponent(fromLocalInput(end, zone))}`
      : "";
  const needUnit = Boolean(chosen?.with_equipment);
  const unitsReady = needUnit && Boolean(locationId) && (!timed || periodQuery !== "");
  const units = useApi<{ units: EquipmentChoice[] }>(
    ["service-equipment", company.public_id, serviceId, locationId, periodQuery],
    `/c/${company.public_id}/extra-services/${serviceId}/equipment?location_id=${locationId}${periodQuery}`,
    unitsReady,
  );
  const offered = unitsReady ? (units.data?.units ?? []) : [];
  const unit = offered.find((u) => u.id === assetId && u.available);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const body: Record<string, unknown> = { service_id: serviceId, location_id: locationId };
        if (needUnit && unit) body.asset_id = unit.id;
        if (chosen?.pricing === "quantity") body.quantity = Number(quantity);
        if (chosen?.pricing === "time") {
          body.period_start = fromLocalInput(start, zone);
          body.period_end = fromLocalInput(end, zone);
        }
        void onSubmit(body);
      }}
    >
      <div className="row">
        <Field label={t("services.location")} hint={t("services.location_hint")}>
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">—</option>
            {(locations.data?.locations ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("services.service")}>
          <select value={serviceId} disabled={!locationId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">—</option>
            {(choices.data?.services ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {serviceTerms(s, t)}
              </option>
            ))}
          </select>
        </Field>
        {chosen?.pricing === "quantity" ? (
          <Field label={t("services.quantity")}>
            <input value={quantity} inputMode="numeric" onChange={(e) => setQuantity(e.target.value.replace(/\D/g, ""))} />
          </Field>
        ) : null}
        {chosen?.pricing === "time" ? (
          <>
            <Field label={t("services.period_start")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={start} onChange={setStart} />
            </Field>
            <Field label={t("services.period_end")} hint={zoneShort(zone)} hintTitle={zone}>
              <MomentField value={end} onChange={setEnd} />
            </Field>
          </>
        ) : null}
      </div>
      {needUnit ? (
        <div className="stack">
          <h3>{t("services.unit_choose")}</h3>
          {!unitsReady ? <p className="muted small">{t("services.unit_after_period")}</p> : null}
          {unitsReady && units.isLoading ? <Loading /> : null}
          <ErrorMessage error={unitsReady ? (units.error as ApiError | null) : null} />
          {unitsReady && units.data && offered.length === 0 ? (
            <p className="muted">{t("services.units_none_attached")}</p>
          ) : null}
          {offered.map((u) => (
            <label key={u.id} style={{ display: "block" }} className={u.available ? undefined : "muted"}>
              <input
                type="radio"
                name="equipment-unit"
                disabled={!u.available}
                checked={u.available && assetId === u.id}
                onChange={() => setAssetId(u.id)}
              />{" "}
              {unitLabel(u)}
              {u.reason ? ` · ${t(`services.unit_reason_${u.reason}`, { location: u.location_name })}` : ""}
            </label>
          ))}
        </div>
      ) : null}
      <ErrorMessage error={error} />
      <div className="actions">
        <button
          type="submit"
          disabled={pending || disabled || !serviceId || (chosen?.pricing === "time" && !end) || (needUnit && !unit)}
        >
          {t("services.add")}
        </button>
      </div>
    </form>
  );
}

/** Services of an order: each its own line; a linked one opens the rental card on its settings,
 * a standalone one its own card (§ 13.4.5). New standalone services go to an open client order. */
/** A standalone service is added to an order in a window (customer's decision of 09.12.2026). */
export function OrderServiceAdder({ order, onDone }: { order: Order; onDone: () => Promise<void> }) {
  const company = useCompany();
  const queryClient = useQueryClient();
  const add = useCommand<Record<string, unknown>, { line: ServiceLine }>(`/c/${company.public_id}/service-lines`);
  return (
    <StandaloneFields
      pending={add.pending}
      error={add.error}
      onSubmit={async (body) => {
        if (await add.run({ ...body, order_id: order.id })) {
          await queryClient.invalidateQueries({ queryKey: ["order-services", company.public_id, order.id] });
          await onDone();
        }
      }}
    />
  );
}

export function OrderServices({
  order,
  onChange,
  adder = true,
}: {
  order: Order;
  onChange: () => Promise<void>;
  adder?: boolean;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const key = ["order-services", company.public_id, order.id];
  const lines = useApi<{ lines: ServiceLine[] }>(key, `/c/${company.public_id}/orders/${order.id}/services`);
  const add = useCommand<Record<string, unknown>, { line: ServiceLine }>(`/c/${company.public_id}/service-lines`);
  // A preliminary order takes standalone services too (decision З2).
  const open = order.state === "preliminary" || order.state === "open" || order.state === "ready_to_close";

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: key });
    await onChange();
  }

  const items = lines.data?.lines ?? [];
  if (!items.length && !(adder && open && order.client_id && can("order.edit"))) return null;
  return (
    <Card title={t("services.title")}>
      {lines.isLoading ? <Loading /> : null}
      {items.map((line) => (
        <LineView
          key={line.id}
          line={line}
          onDone={refresh}
          open={false}
          link={companyPath(company, line.rental_id ? `/rentals/${line.rental_id}#service-${line.id}` : `/rentals/service-lines/${line.id}`)}
        />
      ))}
      {adder && open && order.client_id && can("order.edit") ? (
        <>
          <h3>{t("services.add_standalone")}</h3>
          <StandaloneFields
            pending={add.pending}
            error={add.error}
            onSubmit={async (body) => {
              if (await add.run({ ...body, order_id: order.id })) await refresh();
            }}
          />
        </>
      ) : null}
    </Card>
  );
}

/** Card of a standalone service (§ 13.4.5, § 13.4.11). */
export function ServiceLinePage() {
  const { id = "" } = useParams();
  return <ServiceLineView id={id} />;
}

const SERVICE_LINE_LINK = /\/c\/[^/]+\/rentals\/service-lines\/([0-9a-f-]{36})$/;

/** A link to an ordered service opens its window (customer's decision of 18.12.2026). */
export function ServiceLineWindows({ children }: { children: ReactNode }) {
  return (
    <LinkWindows pattern={SERVICE_LINE_LINK} render={(id, onClose) => <ServiceLineView key={id} id={id} onClose={onClose} />}>
      {children}
    </LinkWindows>
  );
}

/** An ordered service: on its page, or — with `onClose` — in a window over the page it is opened
 * from, in the frame of the window of a trip (customer's decision of 18.12.2026). */
export function ServiceLineView({ id, onClose }: { id: string; onClose?: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const key = ["service-line", company.public_id, id];
  const line = useApi<{ line: ServiceLine }>(key, `/c/${company.public_id}/service-lines/${id}`);
  const data = line.data?.line;
  // The order of the service is named by its number, as that of a rental and of a trip
  // (customer's remark of 19.12.2026) — for whoever may see the orders.
  const can = useCan();
  const order = useApi<{ order: { number: number } }>(
    ["order", company.public_id, data?.order_id ?? ""],
    `/c/${company.public_id}/orders/${data?.order_id ?? ""}`,
    Boolean(data?.order_id) && can("order.view"),
  );
  if (!data) {
    const waiting = line.isLoading ? <Loading /> : <ErrorMessage error={line.error as ApiError} />;
    if (onClose) {
      return (
        <CardWindow title={t("services.service")} tab={t("services.service")} onClose={onClose}>
          {waiting}
        </CardWindow>
      );
    }
    return <div className="page">{waiting}</div>;
  }
  const card = (
    <>
      <p>
        <Link to={companyPath(company, `/orders/${data.order_id}`)}>
          {onClose ? "" : "← "}
          {order.data ? t("bookings.order_number", { number: order.data.order.number }) : t("rentals.open_order")}
        </Link>
      </p>
      {onClose ? null : (
        <h1>
          {data.name} · {t(`services.state_${data.state}`)}
        </h1>
      )}
      {onClose ? null : <TagsLine kind="service_line" id={data.id} />}
      <Card>
        <LineView
          line={data}
          open
          onDone={async () => {
            await queryClient.invalidateQueries({ queryKey: key });
            await queryClient.invalidateQueries({ queryKey: ["order", company.public_id, data.order_id] });
            await queryClient.invalidateQueries({ queryKey: ["order-services", company.public_id] });
          }}
        />
      </Card>
    </>
  );
  if (!onClose) return <div className="page">{card}</div>;
  return (
    <CardWindow
      title={data.number ? t("services.window_title", { number: data.number }) : data.name}
      state={<span className="badge">{t(`services.state_${data.state}`)}</span>}
      tab={t("services.service")}
      tags={<TagsLine head kind="service_line" id={data.id} />}
      onClose={onClose}
    >
      {card}
    </CardWindow>
  );
}

/** Booking a service (customer's decision of 11.11.2026): a new order with only a standalone
 * service (§ 12.1.4; decision У1), as a booking of a vehicle — the client may be set later, in
 * the order; the service does not start without one. */
export function NewServiceOrderPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [client, setClient] = useState<Client | null>(null);
  const clients = useApi<{ clients: Client[] }>(
    ["clients", company.public_id, query],
    `/c/${company.public_id}/clients?q=${encodeURIComponent(query)}`,
  );
  const add = useCommand<Record<string, unknown>, { line: ServiceLine }>(`/c/${company.public_id}/service-lines`);
  // Two ways in, as with a vehicle (decision of 11.11.2026): «create a service» makes it and
  // starts it at once — like the issue of a rental, so the client is needed; «book a service»
  // only books it, the client may wait.
  const [params] = useSearchParams();
  const now = params.get("mode") === "now";
  const [startError, setStartError] = useState<ApiError | null>(null);
  const [starting, setStarting] = useState(false);
  return (
    <div className="page">
      <p>
        <Link to={companyPath(company, "/rentals?tab=catalog")}>← {t("rentals.tab_catalog")}</Link>
      </p>
      <h1>{t(now ? "rentals.action_service_now" : "rentals.action_service")}</h1>
      <Card title={t("rentals.client")}>
        <p className="muted small">{t(now ? "services.client_now" : "services.client_later")}</p>
        {client ? (
          <p>
            <strong>{clientName(client)}</strong>{" "}
            <button type="button" className="link" onClick={() => setClient(null)}>
              {t("services.change_client")}
            </button>
          </p>
        ) : (
          <>
            <Field label={t("clients.search")}>
              <input value={query} onChange={(e) => setQuery(e.target.value)} />
            </Field>
            <ul>
              {(clients.data?.clients ?? []).slice(0, 20).map((c) => (
                <li key={c.id}>
                  <button type="button" className="link" onClick={() => setClient(c)}>
                    {clientName(c)}
                  </button>{" "}
                  <span className="small muted">{c.contacts.map((x) => x.value).join(", ")}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      <Card title={t("services.service")}>
        <StandaloneFields
          pending={add.pending || starting}
          error={add.error}
          disabled={now && !client}
          onSubmit={async (body) => {
            setStartError(null);
            const result = await add.run({ ...body, ...(client ? { client_id: client.id } : {}) });
            if (!result) return;
            if (now) {
              // The service is made; if its start is refused it stays booked in the order.
              setStarting(true);
              try {
                await api(`/c/${company.public_id}/service-lines/${result.line.id}/start`, {
                  method: "POST",
                  body: { expected_version: result.line.version },
                  idempotencyKey: crypto.randomUUID(),
                });
              } catch (caught) {
                setStartError(caught as ApiError);
                return;
              } finally {
                setStarting(false);
              }
            }
            navigate(companyPath(company, `/orders/${result.line.order_id}`));
          }}
        />
        <ErrorMessage error={startError} />
      </Card>
    </div>
  );
}
