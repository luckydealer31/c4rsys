import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CatalogMake, CatalogModel, VehicleOptions } from "../../api/types";
import { ErrorMessage, Field } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { clientName } from "../clients/ClientsPage";
import { ClientFinder } from "../rentals/IssuePage";
import { NO_OWNER, OwnerCardPicker, ownerBody, type OwnerValue } from "./OwnerCardPicker";

/** The parts of an intake of a vehicle by its plate (customer's decision of 25.12.2026), the same
 * in every application that takes vehicles in — the service, the tyre fitting. */

const OTHER = "__other";
// A phone is what a client is asked for at the gate: its row stands ready.
const NEW_CLIENT: OwnerValue = { ...NO_OWNER, party: "person", contacts: [{ choice: "phone", value: "" }] };

/** What an intake knows of a vehicle whatever the application is. */
export type FoundVehicle = {
  id: string;
  name: string;
  plate: string;
  relation: "own" | "managed" | "client";
  /** Found by the whole plate, VIN or ID, not by a part. */
  exact: boolean;
  client: { name: string; phone: string } | null;
};

/** The vehicles for the text typed: `mark` stands beside the name — why a vehicle is not taken in,
 * or that it is expected; `line` — what is known of its last visit. */
export function VehicleFinder<V extends FoundVehicle>({
  name,
  path,
  text,
  setText,
  onChoose,
  mark,
  line,
  mayCreate,
  createRight,
}: {
  /** The name of the read among the others. */
  name: string;
  path: string;
  text: string;
  setText: (text: string) => void;
  onChoose: (vehicle: V | "new") => void;
  mark: (vehicle: V) => ReactNode;
  line: (vehicle: V) => string;
  mayCreate: boolean;
  /** The right a new vehicle needs, by its name. */
  createRight: string;
}) {
  const { t } = useTranslation();
  const company = useCompany();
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
    queryKey: [name, company.public_id, asked],
    enabled: asked.length >= 2,
    retry: false,
    // The vehicle may have been accepted by somebody else a minute ago.
    staleTime: 0,
    queryFn: () =>
      api<{ vehicles: V[] }>(path, { method: "POST", body: { text: asked } }),
  });
  const settled = asked === value && value.length >= 2 && search.data !== undefined;
  const found = settled ? search.data.vehicles : [];
  const whole = found.filter((v) => v.exact);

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
          {found.map((v) => (
            <li key={v.id}>
              <button type="button" onClick={() => onChoose(v)}>
                <span className="intake-name">
                  <strong>{v.name}</strong>
                  {v.plate && !v.name.includes(v.plate) ? <span>{v.plate}</span> : null}
                  {mark(v)}
                </span>
                <span className="small muted">
                  {[
                    v.client ? [v.client.name, v.client.phone].filter(Boolean).join(", ") : t(`vehicles.relation_${v.relation}`),
                    line(v),
                  ].join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {settled && whole.length === 0 ? (
        // Only a vehicle of a client is made here: a right of its own (decision of 25.12.2026).
        mayCreate ? (
          <div className="actions">
            <button type="button" className={found.length ? "secondary" : ""} onClick={() => onChoose("new")}>
              {t("service.intake_new")}
            </button>
          </div>
        ) : (
          <p className="muted small">{t("service.intake_new_no_right", { right: createRight })}</p>
        )
      ) : null}
    </div>
  );
}

export type NewVehicle = {
  vehicle_type: string;
  make: string;
  make_other: string;
  model: string;
  model_other: string;
  plate: string;
  vin: string;
  odometer_unit: string;
};

export const NO_CAR: NewVehicle = {
  vehicle_type: "passenger_car",
  make: "",
  make_other: "",
  model: "",
  model_other: "",
  plate: "",
  vin: "",
  odometer_unit: "km",
};

/** Whether anything names the vehicle: a make, a model or a plate. */
export function carNamed(car: NewVehicle): boolean {
  return Boolean(car.make && car.make !== OTHER) || [car.make_other, car.model_other, car.plate].some((x) => x.trim());
}

export function carBody(car: NewVehicle): Record<string, unknown> {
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

export type ChosenClient = { id: string; name: string; phone: string };

export function clientNamed(value: OwnerValue | null): boolean {
  return value !== null && Boolean(value.card_id || value.last_name.trim() || value.first_name.trim() || value.company_name.trim());
}

/** The client of a request: the one of the list, or the card written here. */
export function clientBody(client: ChosenClient | null, newClient: OwnerValue | null): Record<string, unknown> {
  if (client) return { client_id: client.id };
  if (!newClient) return {};
  const owner = ownerBody("client", newClient);
  return owner.owner_client_id ? { client_id: owner.owner_client_id } : { client: owner.owner_card };
}

/** The client of the vehicle: known already, found in the list, or a new one. */
export function ClientChoice({
  client,
  setClient,
  newClient,
  setNewClient,
}: {
  client: ChosenClient | null;
  setClient: (client: ChosenClient | null) => void;
  newClient: OwnerValue | null;
  setNewClient: (value: OwnerValue | null) => void;
}) {
  const { t } = useTranslation();
  const can = useCan();
  if (client) {
    return (
      <div className="intake-client">
        <span>
          <span className="muted">{t("rentals.client")}:</span> <strong>{client.name}</strong>
          {client.phone ? <span className="muted small"> {client.phone}</span> : null}
        </span>
        <button type="button" className="secondary" onClick={() => setClient(null)}>
          {t("rentals.change_client")}
        </button>
      </div>
    );
  }
  if (newClient) {
    return (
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
    );
  }
  return (
    <ClientFinder
      onPick={(c) =>
        setClient({ id: c.id, name: clientName(c), phone: c.contacts.find((x) => x.kind === "phone")?.value ?? "" })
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
  );
}

/** The least of a new client vehicle; the rest is filled in its card later (§ 8.1.10). */
export function NewCar({ car, set }: { car: NewVehicle; set: (change: Partial<NewVehicle>) => void }) {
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
