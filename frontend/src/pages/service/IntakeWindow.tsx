import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { api } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CatalogMake, CatalogModel, IntakeVehicle, ServiceOperation, VehicleOptions } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { clientName } from "../clients/ClientsPage";
import { ClientFinder } from "../rentals/IssuePage";
import { useLocations } from "../settings/LocationsPage";
import { NO_OWNER, OwnerCardPicker, ownerBody, type OwnerValue } from "../vehicles/OwnerCardPicker";
import {
  HOLDING_STATES,
  OPERATION_KEYS,
  serviceLocations,
  useServiceOperations,
  useServicePosts,
  useServiceWorks,
  workTerms,
  zoneOf,
} from "./hooks";
import { insideNow, recordsOf, refusalOf, typedAs } from "./intake";

const OTHER = "__other";
// A phone is what a client is asked for at the gate: its row stands ready.
const NEW_CLIENT: OwnerValue = { ...NO_OWNER, party: "person", contacts: [{ choice: "phone", value: "" }] };

/** The intake of a vehicle by its plate (customer's decision of 25.12.2026): the plate finds the
 * vehicle with its client and earlier visits; what is not found is entered here; then the reason
 * and «Accept». Everything is written by one command, so a refusal leaves nothing half-made. */
export function IntakeWindow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<IntakeVehicle | "new" | null>(null);
  return (
    <Modal roomy title={t("service.accept_title")} onClose={onClose}>
      {chosen === null ? (
        <Finder text={text} setText={setText} onChoose={setChosen} />
      ) : (
        <IntakeForm
          vehicle={chosen === "new" ? null : chosen}
          typed={text}
          onOther={() => setChosen(null)}
        />
      )}
    </Modal>
  );
}

function Finder({
  text,
  setText,
  onChoose,
}: {
  text: string;
  setText: (text: string) => void;
  onChoose: (vehicle: IntakeVehicle | "new") => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const input = useRef<HTMLInputElement>(null);
  const value = text.trim();
  const [asked, setAsked] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(value), 300);
    return () => window.clearTimeout(timer);
  }, [value]);
  // After the window itself has opened: an opened window takes the focus to its cross.
  useEffect(() => {
    const timer = window.setTimeout(() => input.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const search = useQuery({
    queryKey: ["service-intake", company.public_id, asked],
    enabled: asked.length >= 2,
    retry: false,
    // The vehicle may have been accepted by somebody else a minute ago.
    staleTime: 0,
    queryFn: () =>
      api<{ vehicles: IntakeVehicle[] }>(`/c/${company.public_id}/service/intake/search`, {
        method: "POST",
        body: { text: asked },
      }),
  });
  const settled = asked === value && value.length >= 2 && search.data !== undefined;
  const found = settled ? search.data.vehicles : [];
  const whole = found.filter((v) => v.exact);
  const zone = zoneOf(undefined, company);

  return (
    <div className="stack">
      <Field label={t("service.intake_find")} hint={t("service.intake_find_hint")}>
        <input
          ref={input}
          value={text}
          autoComplete="off"
          autoCapitalize="characters"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            const [only] = whole;
            if (e.key === "Enter" && settled && whole.length === 1 && only) {
              e.preventDefault();
              onChoose(only);
            }
          }}
        />
      </Field>
      <ErrorMessage error={asked === value ? (search.error as never) : null} />
      <div role="status">
        {settled && found.length === 0 ? <p>{t("service.intake_none", { text: value })}</p> : null}
      </div>
      {found.length ? (
        <ul className="intake-found" aria-label={t("service.vehicle")}>
          {found.map((v) => {
            const inside = insideNow(v);
            const [record] = recordsOf(v);
            const refusal = refusalOf(v);
            const last = v.visits[0];
            return (
              <li key={v.id}>
                <button type="button" onClick={() => onChoose(v)}>
                  <span className="intake-name">
                    <strong>{v.name}</strong>
                    {v.plate && !v.name.includes(v.plate) ? <span>{v.plate}</span> : null}
                    {inside ? (
                      <span className="badge warn">{t("service.intake_inside", { number: inside.number })}</span>
                    ) : refusal ? (
                      <span className="badge">{t(`errors.${refusal}`)}</span>
                    ) : record ? (
                      <span className="badge ok">
                        {record.planned_start
                          ? t("service.intake_record_at", { at: formatMoment(record.planned_start, zone, i18n.language) })
                          : t("service.intake_record", { number: record.number })}
                      </span>
                    ) : null}
                  </span>
                  <span className="small muted">
                    {[
                      v.client ? [v.client.name, v.client.phone].filter(Boolean).join(", ") : t(`vehicles.relation_${v.relation}`),
                      last
                        ? t("service.intake_last_visit", { at: formatMoment(last.at, zone, i18n.language), reason: last.reason })
                        : t("service.intake_no_visits"),
                    ].join(" · ")}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {settled && whole.length === 0 ? (
        // Only a vehicle of a client is made here: a right of its own (decision of 25.12.2026).
        can("vehicle.create") || can("service.client_vehicle") ? (
          <div className="actions">
            <button type="button" className={found.length ? "secondary" : ""} onClick={() => onChoose("new")}>
              {t("service.intake_new")}
            </button>
          </div>
        ) : (
          <p className="muted small">{t("service.intake_new_no_right", { right: t("permissions.service_client_vehicle") })}</p>
        )
      ) : null}
    </div>
  );
}

type NewVehicle = {
  vehicle_type: string;
  make: string;
  make_other: string;
  model: string;
  model_other: string;
  plate: string;
  vin: string;
  odometer_unit: string;
};

function IntakeForm({
  vehicle,
  typed,
  onOther,
}: {
  vehicle: IntakeVehicle | null;
  typed: string;
  onOther: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const locations = useLocations();
  const works = useServiceWorks();
  const posts = useServicePosts();
  const inService = useServiceOperations("active=1");
  const places = serviceLocations(locations.data?.locations);
  const records = vehicle ? recordsOf(vehicle) : [];
  const inside = vehicle ? insideNow(vehicle) : null;
  const refusal = vehicle ? refusalOf(vehicle) : null;

  const [car, setCar] = useState<NewVehicle>({
    vehicle_type: "passenger_car",
    make: "",
    make_other: "",
    model: "",
    model_other: "",
    odometer_unit: "km",
    ...typedAs(typed),
  });
  // A vehicle that has a record came by it, unless another reason is chosen — PROPOSAL (agent).
  const [recordId, setRecordId] = useState(records[0]?.id ?? "");
  const record = records.find((r) => r.id === recordId) ?? null;
  // An own or managed vehicle is served for the company itself, unless a client is chosen (§ 16.6.8).
  const [internal, setInternal] = useState(vehicle !== null && vehicle.relation !== "client");
  const [client, setClient] = useState<{ id: string; name: string; phone: string } | null>(vehicle?.client ?? null);
  const [newClient, setNewClient] = useState<OwnerValue | null>(null);
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [locationId, setLocationId] = useState(vehicle?.location_id ?? "");
  const [postId, setPostId] = useState<string | null>(null);
  const accept = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/intake`,
  );
  const reasonField = useRef<HTMLTextAreaElement>(null);
  // Of a known vehicle only the reason is asked; a new one begins with its own fields.
  useEffect(() => {
    if (vehicle) reasonField.current?.focus();
  }, [recordId, vehicle]);

  // § 16.2.2: a single available service location is set by itself.
  const place = record
    ? places.find((l) => l.id === record.location_id)
    : (places.find((l) => l.id === locationId) ?? (places.length === 1 ? places[0] : undefined));
  const zone = zoneOf(place, company);
  const placePosts = (posts.data?.posts ?? []).filter((p) => p.location_id === place?.id && p.state === "active");
  const takenPosts = new Set(
    (inService.data?.operations ?? [])
      // One opened again after its finish holds no post (§ 16.8.2).
      .filter((o) => HOLDING_STATES.includes(o.state) && !o.post_released_at && !o.finished_at)
      .map((o) => o.post_id),
  );
  const wanted = postId ?? record?.post_id ?? "";
  const post = placePosts.some((p) => p.id === wanted) ? wanted : "";
  const active = (works.data?.works ?? []).filter((w) => w.state === "active");

  const named = Boolean(car.make && car.make !== OTHER) || [car.make_other, car.model_other, car.plate].some((x) => x.trim());
  const clientReady =
    internal || client !== null || (newClient !== null && Boolean(newClient.card_id || newClient.last_name.trim() || newClient.first_name.trim() || newClient.company_name.trim()));
  const ready = record ? Boolean(place) : Boolean(place && reason.trim() && clientReady && (vehicle || named));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || accept.pending) return;
    let body: Record<string, unknown>;
    if (record) {
      body = { operation_id: record.id, expected_version: record.version, post_id: post || null };
    } else {
      body = { location_id: place?.id, post_id: post || null, reason, work_ids: chosen };
      if (vehicle) body.vehicle_card_id = vehicle.id;
      else body.vehicle = carBody(car);
      if (internal) body.internal = true;
      else if (client) body.client_id = client.id;
      else if (newClient) {
        const owner = ownerBody("client", newClient);
        if (owner.owner_client_id) body.client_id = owner.owner_client_id;
        else body.client = owner.owner_card;
      }
    }
    const result = await accept.run(body);
    if (!result) return;
    await Promise.all(
      [...OPERATION_KEYS, "clients"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
    navigate(companyPath(company, `/service/operations/${result.operation.id}`));
  }

  const here =
    accept.error?.code === "VEHICLE_ALREADY_HERE"
      ? (accept.error.params as { card_id: string; name: string; state: string })
      : null;

  return (
    <form className="stack" onSubmit={submit}>
      <div className="intake-vehicle">
        <div>
          <strong>{vehicle ? vehicle.name : t("service.intake_new_title")}</strong>
          {vehicle?.plate && !vehicle.name.includes(vehicle.plate) ? ` · ${vehicle.plate}` : ""}
          {vehicle ? <span className="muted small"> {t(`vehicles.relation_${vehicle.relation}`)}</span> : null}
        </div>
        <button type="button" className="secondary" onClick={onOther}>
          {t("service.intake_other")}
        </button>
      </div>
      {vehicle ? <Visits vehicle={vehicle} zone={zone} /> : <NewCar car={car} set={(change) => setCar({ ...car, ...change })} />}

      {inside ? (
        <p className="alert warn">
          {t("service.intake_inside", { number: inside.number })}: {inside.reason}.{" "}
          <Link to={companyPath(company, `/service/operations/${inside.id}`)}>{t("service.schedule_open")}</Link>
        </p>
      ) : refusal && vehicle ? (
        <p className="alert warn">
          {t(`errors.${refusal}`)}{" "}
          <Link to={companyPath(company, `/vehicles/${vehicle.id}`)}>{t("vehicles.already_here_open")}</Link>
        </p>
      ) : (
        <>
          {records.length ? (
            <fieldset className="intake-records">
              <legend>{t("service.intake_by")}</legend>
              {records.map((r) => (
                <label key={r.id}>
                  <input type="radio" name="record" checked={recordId === r.id} onChange={() => { setRecordId(r.id); setPostId(null); }} />{" "}
                  {t("service.intake_record", { number: r.number })}
                  {r.planned_start
                    ? `, ${formatMoment(r.planned_start, zoneOf(places.find((l) => l.id === r.location_id), company), i18n.language)}`
                    : ""}
                  : {r.reason}
                </label>
              ))}
              <label>
                <input type="radio" name="record" checked={recordId === ""} onChange={() => { setRecordId(""); setPostId(null); }} />{" "}
                {t("service.intake_fresh")}
              </label>
            </fieldset>
          ) : null}
          {record ? null : (
            <>
              {vehicle && vehicle.relation !== "client" ? (
                <label className="small">
                  <input type="checkbox" checked={internal} onChange={() => setInternal(!internal)} />{" "}
                  {t("orders.internal_order")}
                </label>
              ) : null}
              {internal ? null : client ? (
                <div className="intake-client">
                  <span>
                    <span className="muted">{t("rentals.client")}:</span> <strong>{client.name}</strong>
                    {client.phone ? <span className="muted small"> {client.phone}</span> : null}
                  </span>
                  <button type="button" className="secondary" onClick={() => setClient(null)}>
                    {t("rentals.change_client")}
                  </button>
                </div>
              ) : newClient ? (
                <div className="intake-new-client">
                  <OwnerCardPicker
                    relation="client"
                    required
                    brief
                    title={t("rentals.new_client")}
                    value={newClient}
                    set={(change) => setNewClient({ ...newClient, ...change })}
                  />
                  <button type="button" className="secondary" onClick={() => setNewClient(null)}>
                    {t("service.intake_client_from_list")}
                  </button>
                </div>
              ) : (
                <ClientFinder
                  onPick={(c) =>
                    setClient({
                      id: c.id,
                      name: clientName(c),
                      phone: c.contacts.find((x) => x.kind === "phone")?.value ?? "",
                    })
                  }
                  onCreate={() => setNewClient(NEW_CLIENT)}
                  aside={
                    can("client.create") ? (
                      <button type="button" className="secondary" onClick={() => setNewClient(NEW_CLIENT)}>
                        {t("rentals.new_client")}
                      </button>
                    ) : undefined
                  }
                />
              )}
              <Field label={t("service.reason")}>
                <textarea ref={reasonField} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
              </Field>
              {active.length ? (
                <details className="intake-works">
                  <summary>
                    {t("service.works")}
                    <span className="muted small">
                      {" "}
                      {chosen.length ? active.filter((w) => chosen.includes(w.id)).map((w) => w.name).join(", ") : t("service.works_later")}
                    </span>
                  </summary>
                  <div className="toggle-grid">
                    {active.map((w) => (
                      <label key={w.id} className="small">
                        <input
                          type="checkbox"
                          checked={chosen.includes(w.id)}
                          onChange={() =>
                            setChosen(chosen.includes(w.id) ? chosen.filter((x) => x !== w.id) : [...chosen, w.id])
                          }
                        />{" "}
                        {w.name} <span className="muted">{workTerms(w, t)}</span>
                      </label>
                    ))}
                  </div>
                </details>
              ) : null}
            </>
          )}
          <div className="row halves">
            {places.length > 1 || !place ? (
              <Field label={t("service.location")}>
                <select
                  value={place?.id ?? ""}
                  disabled={record !== null}
                  onChange={(e) => { setLocationId(e.target.value); setPostId(null); }}
                >
                  {place ? null : <option value="">—</option>}
                  {places.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            {placePosts.length ? (
              <Field label={t("service.place")}>
                <select value={post} onChange={(e) => setPostId(e.target.value)}>
                  <option value="">{t("service.general_zone")}</option>
                  {placePosts.map((p) => (
                    <option key={p.id} value={p.id} disabled={takenPosts.has(p.id) && p.id !== post}>
                      {takenPosts.has(p.id) ? t("service.intake_post_taken", { name: p.name }) : p.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          {here ? (
            <p className="alert warn">
              {t(here.state === "archived" ? "vehicles.already_archived" : "vehicles.already_here", { name: here.name })}{" "}
              <Link to={companyPath(company, `/vehicles/${here.card_id}`)}>{t("vehicles.already_here_open")}</Link>
            </p>
          ) : (
            <ErrorMessage error={accept.error} />
          )}
          <div className="actions">
            <button type="submit" disabled={!ready || accept.pending}>
              {t("service.accept")}
            </button>
          </div>
          <p className="muted small">{t("service.accept_hint")}</p>
        </>
      )}
    </form>
  );
}

function carBody(car: NewVehicle): Record<string, unknown> {
  const listed = car.make !== "" && car.make !== OTHER;
  return {
    transport_class: "ground",
    vehicle_type: car.vehicle_type,
    odometer_unit: car.odometer_unit,
    plate: car.plate.trim(),
    vin: car.vin.trim(),
    ...(listed ? { make: car.make } : { make_other: car.make_other.trim() }),
    ...(listed && car.model && car.model !== OTHER ? { model: car.model } : { model_other: car.model_other.trim() }),
  };
}

/** The earlier visits of the vehicle: what it came with and what was done. */
function Visits({ vehicle, zone }: { vehicle: IntakeVehicle; zone: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  if (vehicle.visits.length === 0) return <p className="muted small">{t("service.intake_no_visits")}</p>;
  return (
    <div>
      <div className="muted small">{t("service.intake_visits", { shown: vehicle.visits.length, total: vehicle.visits_count })}</div>
      <ul className="intake-visits">
        {vehicle.visits.map((v) => (
          <li key={v.id}>
            <Link to={companyPath(company, `/service/operations/${v.id}`)}>№ {v.number}</Link>{" "}
            <span className="muted">{formatMoment(v.at, zone, i18n.language)}</span> {v.reason}
            {v.works.length ? <span className="muted"> — {v.works.join(", ")}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The least of a new client vehicle; the rest is filled in its card later (§ 8.1.10). */
function NewCar({ car, set }: { car: NewVehicle; set: (change: Partial<NewVehicle>) => void }) {
  const { t, i18n } = useTranslation();
  const options = useApi<VehicleOptions>(["vehicle-options"], "/catalog/vehicle-options");
  const hasCatalog = options.data?.catalog_types.includes(car.vehicle_type) ?? false;
  const makes = useApi<{ makes: CatalogMake[] }>(
    ["vehicle-makes", car.vehicle_type],
    `/catalog/vehicle-makes?type=${car.vehicle_type}`,
    hasCatalog,
  );
  const listed = hasCatalog && car.make !== "" && car.make !== OTHER;
  const models = useApi<{ models: CatalogModel[] }>(
    ["vehicle-models", car.make],
    `/catalog/vehicle-makes/${encodeURIComponent(car.make)}/models`,
    listed,
  );
  const all = makes.data?.makes ?? [];
  const popular = all.filter((m) => m.popular);
  const label = (m: CatalogMake) =>
    i18n.language === "ru" && m.name_cyrillic && m.name_cyrillic !== m.name ? `${m.name} (${m.name_cyrillic})` : m.name;
  const option = (m: CatalogMake) => (
    <option key={m.code} value={m.code}>
      {label(m)}
    </option>
  );
  return (
    <div className="stack">
      <div className="row thirds">
        <Field label={t("vehicles.plate_column")}>
          <input autoFocus value={car.plate} autoComplete="off" onChange={(e) => set({ plate: e.target.value })} />
        </Field>
        <Field label={t("vehicles.vehicle_type")}>
          <select
            value={car.vehicle_type}
            onChange={(e) => set({ vehicle_type: e.target.value, make: "", make_other: "", model: "", model_other: "" })}
          >
            {(options.data?.vehicle_types ?? [car.vehicle_type]).map((code) => (
              <option key={code} value={code}>
                {t(`vehicles.type_${code}`)}
              </option>
            ))}
          </select>
        </Field>
        {hasCatalog ? (
          <Field label={t("vehicles.make")}>
            <select value={car.make} onChange={(e) => set({ make: e.target.value, make_other: "", model: "", model_other: "" })}>
              <option value="">—</option>
              {popular.length ? <optgroup label={t("vehicles.popular_makes")}>{popular.map(option)}</optgroup> : null}
              <optgroup label={t("vehicles.all_makes")}>{all.map(option)}</optgroup>
              <option value={OTHER}>{t("vehicles.other_value")}</option>
            </select>
          </Field>
        ) : null}
        {!hasCatalog || car.make === OTHER ? (
          <Field label={t("vehicles.make_other")}>
            <input value={car.make_other} onChange={(e) => set({ make_other: e.target.value })} />
          </Field>
        ) : null}
        {hasCatalog && car.make !== OTHER ? (
          <Field label={t("vehicles.model")}>
            {/* Its place is kept while no make is chosen, so the fields do not jump. */}
            <select value={car.model} disabled={!listed} onChange={(e) => set({ model: e.target.value, model_other: "" })}>
              <option value="">—</option>
              {(models.data?.models ?? []).map((m) => (
                <option key={m.code} value={m.code}>
                  {m.name}
                </option>
              ))}
              <option value={OTHER}>{t("vehicles.other_value")}</option>
            </select>
          </Field>
        ) : null}
        {!hasCatalog || car.make === OTHER || car.model === OTHER ? (
          <Field label={t("vehicles.model_other")}>
            <input value={car.model_other} onChange={(e) => set({ model_other: e.target.value })} />
          </Field>
        ) : null}
        <Field label={t("vehicles.vin")}>
          <input value={car.vin} autoComplete="off" onChange={(e) => set({ vin: e.target.value })} />
        </Field>
        <Field label={t("vehicles.odometer_unit")}>
          <select value={car.odometer_unit} onChange={(e) => set({ odometer_unit: e.target.value })}>
            {["km", "mi"].map((unit) => (
              <option key={unit} value={unit}>
                {t(`vehicles.unit_${unit}`)}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </div>
  );
}
