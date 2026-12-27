import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";

import type { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { ContextType, Location } from "../../api/types";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, IconButton, Loading } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { Icon, type IconName } from "../../components/icons";
import { TimeZoneSelect } from "../../components/TimeZoneSelect";
import { AVAILABLE_CONTEXTS, contextAvailable, inOrder, moduleWorks } from "../../contexts";
import { ScheduleEditor } from "./ScheduleEditor";

// Only types whose modules work are offered (§ 4.1.9).
const CONTEXT_TYPES = AVAILABLE_CONTEXTS;

/** § 4.1.9: only the applications connected to the company — by the company itself in
 * «Applications» (decision of 16.11.2026) or by the platform administrator. */
function connected(company: { modules?: string[] }, type: string): boolean {
  return !company.modules || company.modules.includes(type);
}
const shown = (contexts: Location["contexts"]) => inOrder(contexts.filter((c) => contextAvailable(c.type)));

export function useLocations() {
  const company = useCompany();
  return useApi<{ locations: Location[] }>(
    ["locations", company.public_id],
    `/c/${company.public_id}/locations`,
  );
}

/** Locations with their contexts, state and schedule (§ 4.1–4.4, § 22.1.5–22.1.6). */
/** `creation={false}`: the list only — the button «New location» stands elsewhere on the page. */
export function LocationsEditor({ createOpen = false, creation = true }: { createOpen?: boolean; creation?: boolean }) {
  const { t } = useTranslation();
  const can = useCan();
  const locations = useLocations();
  return (
    <>
      {locations.isLoading ? <Loading /> : null}
      <div className="tiles">
        {(locations.data?.locations ?? []).map((location) => (
          <LocationTile key={location.id} location={location} />
        ))}
      </div>
      {locations.data?.locations.length === 0 ? (
        <p className="muted">{t("locations.none")}</p>
      ) : null}
      {creation && can("location.create") ? <CreateLocation initiallyOpen={createOpen} /> : null}
    </>
  );
}

function useRefresh() {
  const client = useQueryClient();
  const company = useCompany();
  return async () => {
    await client.invalidateQueries({ queryKey: ["locations", company.public_id] });
    // The setup wizard shows readiness from the same data (§ 22.1.12).
    await client.invalidateQueries({ queryKey: ["readiness", company.public_id] });
    // Sections of the menu follow the contexts of the locations (decision of 24.10.2026).
    await client.invalidateQueries({ queryKey: ["company", company.public_id] });
  };
}

/** Creation of a location stays folded under a button (decision of 24.10.2026). */
function CreateLocation({ initiallyOpen }: { initiallyOpen: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(initiallyOpen);
  if (!open) {
    return (
      <div className="actions">
        <button type="button" className="secondary" onClick={() => setOpen(true)}>
          <Icon name="plus" size={18} /> {t("locations.add")}
        </button>
      </div>
    );
  }
  return <CreateLocationForm onDone={() => setOpen(initiallyOpen)} />;
}

/** `bare`: without a card of its own — for a window that has its title. */
export function CreateLocationForm({ onDone, bare = false }: { onDone: () => void; bare?: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState(company.timezone ?? "");
  const [address, setAddress] = useState("");
  // Nothing is chosen in advance (decision 23.10.2026); any combination or none (§ 4.1.1, § 4.1.3).
  const [contexts, setContexts] = useState<ContextType[]>([]);
  // The applications the company has not connected are named, with the way to switch them on.
  const may = useCan()("company.settings");
  const others = CONTEXT_TYPES.filter((type) => !connected(company, type));
  const create = useCommand<Record<string, unknown>, { location: Location }>(
    `/c/${company.public_id}/locations`,
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, unknown> = { name, address, contexts };
    if (timezone) body.timezone = timezone;
    const result = await create.run(body);
    if (result) {
      setName("");
      setAddress("");
      setContexts([]);
      await refresh();
      onDone();
    }
  }

  const form = (
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Field label={t("locations.name")}>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t("companies.timezone")} hint={t("locations.timezone_hint")}>
            <TimeZoneSelect value={timezone} onChange={setTimezone} emptyLabel="—" />
          </Field>
          <Field label={t("locations.address")}>
            <input value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        </div>
        <div className="field">
          <span>{t("locations.contexts")}</span>
          {CONTEXT_TYPES.filter((type) => connected(company, type)).map((type) => (
            <label key={type} style={{ marginRight: 16 }}>
              <input
                type="checkbox"
                checked={contexts.includes(type)}
                onChange={() =>
                  setContexts(contexts.includes(type) ? contexts.filter((c) => c !== type) : [...contexts, type])
                }
              />{" "}
              {t(`contexts.${type}`)}
            </label>
          ))}
          {CONTEXT_TYPES.some((type) => connected(company, type)) ? null : (
            // A new company has no application yet (decision of 16.11.2026).
            <p className="muted small">
              {t("locations.no_apps")}{" "}
              <Link to={companyPath(company, "/company/apps")}>{t("company.tab_apps")}</Link>
            </p>
          )}
          {may && others.length && others.length < CONTEXT_TYPES.length ? (
            <p className="muted small">
              {t("locations.other_apps", { apps: others.map((type) => t(`contexts.${type}`)).join(", ") })}{" "}
              <Link to={companyPath(company, "/company/apps")}>{t("company.tab_apps")}</Link>
            </p>
          ) : null}
          <p className="muted small">{t("locations.contexts_hint")}</p>
        </div>
        <ErrorMessage error={create.error} />
        <div className="actions">
          <button type="submit" disabled={!name.trim() || create.pending}>
            {t("locations.create")}
          </button>
          <button type="button" className="secondary" onClick={onDone}>
            {t("common.cancel")}
          </button>
        </div>
      </form>
  );
  return bare ? form : <Card title={t("locations.create_title")}>{form}</Card>;
}

const CONTEXT_ICONS: Record<ContextType, IconName> = {
  rental: "rentals",
  service: "service",
  tyres: "tyres",
  warehouse: "warehouse",
};

/** A small card of a location (decision of 24.10.2026): name, address, its contexts as icons
 * and «Edit», which opens the location's own page. The pencil stands in the right upper corner,
 * as in the other blocks (customer's decision of 04.12.2026). */
function LocationTile({ location }: { location: Location }) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const company = useCompany();
  return (
    <section className="card tile">
      <div className="tile-head">
        <h3>{location.name}</h3>
        {location.state !== "active" ? (
          <span className="badge warn">{t(`locations.state_${location.state}`)}</span>
        ) : null}
        <span className="block-edit">
          <IconButton
            icon="edit"
            label={t("common.edit")}
            onClick={() => navigate(companyPath(company, `/company/locations/${location.id}`))}
          />
        </span>
      </div>
      {location.address ? <p className="muted small">{location.address}</p> : null}
      <div className="context-icons">
        {shown(location.contexts).length === 0 ? (
          <span className="muted small">{t("locations.no_contexts")}</span>
        ) : null}
        {shown(location.contexts).map((c) => (
          <span
            key={c.id}
            className={`context-icon${c.state === "enabled" ? "" : " off"}`}
            role="img"
            title={`${t(`contexts.${c.type}`)}: ${t(`locations.context_${c.state}`)}`}
            aria-label={`${t(`contexts.${c.type}`)}: ${t(`locations.context_${c.state}`)}`}
          >
            <Icon name={CONTEXT_ICONS[c.type]} size={22} />
          </span>
        ))}
      </div>
    </section>
  );
}

/** The location's own page: everything about it — name, time zone, address, contexts,
 * deactivation and deletion (§ 4.1–4.4). */
export function LocationPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const { id = "" } = useParams();
  const locations = useLocations();
  const location = locations.data?.locations.find((l) => l.id === id);
  return (
    <div className="page">
      <p>
        <Link to={companyPath(company, "/company")}>← {company.display_name}</Link>
      </p>
      {locations.isLoading ? <Loading /> : null}
      {locations.data && !location ? <p className="muted">{t("locations.not_found")}</p> : null}
      {location ? (
        // § 23.5.3 (block 14): changing the location and managing its contexts are separate rights.
        <LocationCard location={location} editable={can("location.edit")} contexts={can("location.contexts.manage")} />
      ) : null}
    </div>
  );
}

function LocationCard({
  location,
  editable,
  contexts,
}: {
  location: Location;
  editable: boolean;
  contexts: boolean;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const refresh = useRefresh();
  const base = `/c/${company.public_id}/locations/${location.id}`;
  const [form, setForm] = useState({
    name: location.name,
    timezone: location.timezone ?? "",
    address: location.address,
  });
  const [asking, setAsking] = useState(false);
  const update = useCommand<Record<string, unknown>, unknown>(base, "PATCH");
  const addContext = useCommand<{ type: string }, unknown>(`${base}/contexts`);
  const state = useCommand<{ action: string; expected_version: number }, unknown>(
    (body) => `${base}/${body.action}`,
  );
  const contextState = useCommand<{ id: string; action: string }, unknown>(
    (body) => `${base}/contexts/${body.id}/${body.action}`,
  );
  const connect = useCommand<{ module: ContextType; locations: string[] }, unknown>(
    (body) => `/c/${company.public_id}/modules/${body.module}/connect`,
  );
  const maySettings = useCan()("company.settings");
  const remove = useCommand<Record<string, never>, unknown>(base, "DELETE");
  const deactivated = location.state === "deactivated";
  // Whoever manages the contexts sees every application, also one the company has not connected
  // yet: it is switched on right here (customer's remark of 27.12.2026).
  const rows = CONTEXT_TYPES.map((type) => ({
    type,
    context: location.contexts.find((c) => c.type === type),
  })).filter((row) => row.context || (contexts && !deactivated));
  // Whether the location has history is asked when «Delete» is pressed: with history it is
  // only deactivated (§ 4.4.1).
  const check = useApi<{ location: Location; has_history: boolean }>(
    ["location-history", company.public_id, location.id, location.version],
    base,
    asking,
  );
  const withHistory = Boolean(check.data?.has_history) || remove.error?.code === "LOCATION_HAS_HISTORY";
  const error =
    update.error ?? addContext.error ?? connect.error ?? state.error ?? contextState.error ?? (remove.error?.code === "LOCATION_HAS_HISTORY" ? null : remove.error);

  async function save(event: FormEvent) {
    event.preventDefault();
    const changes: Record<string, unknown> = { expected_version: location.version };
    if (form.name !== location.name) changes.name = form.name;
    if (form.timezone && form.timezone !== location.timezone) changes.timezone = form.timezone;
    if (form.address !== location.address) changes.address = form.address;
    if ((await update.run(changes)) !== null) await refresh();
  }

  async function run<T>(command: { run: (body: T) => Promise<unknown> }, body: T) {
    if ((await command.run(body)) !== null) await refresh();
  }

  /** An application the company has not connected yet is connected together with this location;
   * the server creates the context or switches the former one on again (§ 4.1.7). */
  async function switchOn(type: ContextType, context?: { id: string }) {
    if (!connected(company, type)) await run(connect, { module: type, locations: [location.id] });
    else if (context) await run(contextState, { id: context.id, action: "enable" });
    else await run(addContext, { type });
  }
  const switching = connect.pending || addContext.pending || contextState.pending;

  return (
    <Card>
      <h2>
        {location.name}{" "}
        <span className={`badge ${location.state === "active" ? "ok" : "warn"}`}>
          {t(`locations.state_${location.state}`)}
        </span>
      </h2>
      <table>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="muted">
                {t("locations.contexts")}: {t("locations.no_contexts")}
              </td>
            </tr>
          ) : null}
          {rows.map(({ type, context: c }) => (
            <tr key={type}>
              <td>{t(`contexts.${type}`)}</td>
              <td>{t(`locations.context_${c?.state ?? "absent"}`)}</td>
              <td>
                {!moduleWorks(type)
                  ? t("contexts.state_module_later")
                  : c?.state === "enabled"
                    ? c.ready
                      ? t("locations.ready")
                      : t("locations.not_ready")
                    : "—"}
              </td>
              <td>
                {!contexts ? null : c?.state === "enabled" ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={switching}
                    onClick={() => void run(contextState, { id: c.id, action: "disable" })}
                  >
                    {t("locations.disable_context")}
                  </button>
                ) : deactivated ? null : connected(company, type) || maySettings ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={switching}
                    onClick={() => void switchOn(type, c)}
                  >
                    {t("locations.enable_context")}
                  </button>
                ) : (
                  <span className="muted small">{t("locations.app_by_settings")}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* § 4.2.3, § 22.1.6 (block 16 B): weekly schedule, date exceptions, contexts' own ones. */}
      <ScheduleEditor location={location} editable={editable && !deactivated} />
      {!editable && (contexts || error) ? <Refusal error={error} /> : null}
      {editable ? (
        <form className="stack" onSubmit={save}>
          <div className="row">
            <Field label={t("locations.name")}>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label={t("companies.timezone")}>
              <TimeZoneSelect
                value={form.timezone}
                onChange={(timezone) => setForm({ ...form, timezone })}
                emptyLabel="—"
              />
            </Field>
            <Field label={t("locations.address")}>
              <input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
            </Field>
          </div>
          <Refusal error={error} />
          {/* «Save» and «Delete the location» by default. «Delete» puts a warning with its own
              two buttons in their place: «Delete» and «Cancel» for a location without history,
              «Deactivate» and «Cancel» for one with history (customer's decision of 04.12.2026). */}
          {asking ? (
            check.data ? (
              <div className="alert warn with-icon" role="alert" data-testid="location-ask">
                <MotionIcon name="alert" size={18} autoplay />
                <div>
                  {withHistory ? t("locations.kept_hint") : t("locations.delete_ask", { name: location.name })}
                  <div className="actions" style={{ marginTop: 8 }}>
                    {withHistory ? (
                      deactivated ? null : (
                        <button
                          type="button"
                          disabled={state.pending}
                          onClick={async () => {
                            await run(state, { action: "deactivate", expected_version: location.version });
                            setAsking(false);
                          }}
                        >
                          {t("locations.deactivate")}
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        className="danger"
                        disabled={remove.pending}
                        onClick={async () => {
                          if ((await remove.run({})) !== null) {
                            await refresh();
                            navigate(companyPath(company, "/company"));
                          }
                        }}
                      >
                        {t("locations.delete")}
                      </button>
                    )}
                    <button type="button" className="secondary" onClick={() => setAsking(false)}>
                      {t("common.cancel")}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <Loading />
            )
          ) : (
            <div className="actions">
              <button type="submit" disabled={update.pending}>
                {t("common.save")}
              </button>
              {deactivated ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={state.pending}
                  onClick={() => void run(state, { action: "restore", expected_version: location.version })}
                >
                  {t("locations.restore")}
                </button>
              ) : null}
              <button type="button" className="secondary" onClick={() => setAsking(true)}>
                {t("locations.delete_button")}
              </button>
            </div>
          )}
        </form>
      ) : null}
    </Card>
  );
}

/** A refusal; for unfinished operations the list of what blocks it (§ 4.4.1–4.4.2). */
function Refusal({ error }: { error: ApiError | null }) {
  const { t } = useTranslation();
  const blockers = error?.params?.blockers;
  if (!error || !Array.isArray(blockers)) return <ErrorMessage error={error} />;
  return (
    <div className="alert error" role="alert">
      {t(`errors.${error.code.toLowerCase()}`)}
      <ul>
        {blockers.map((code) => (
          <li key={String(code)}>{t(`locations.blocker_${String(code)}`)}</li>
        ))}
      </ul>
    </div>
  );
}
