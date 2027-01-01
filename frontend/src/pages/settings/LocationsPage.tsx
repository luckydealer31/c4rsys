import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { CardFrame, useCardFrame, useCardId } from "../../components/cardFrame";
import { LinkWindows } from "../../components/CardWindow";

import type { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { ContextType, Location, ScheduleConflict, ScheduleInterval } from "../../api/types";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { CompanyTabs } from "../../layout/CompanyTabs";
import { SubBar } from "../../layout/SubBar";
import { Icon } from "../../components/icons";
import { TimeZoneSelect } from "../../components/TimeZoneSelect";
import { AVAILABLE_CONTEXTS, CONTEXT_ICONS } from "../../contexts";
import { SectionSearch } from "../search/SearchPage";
import { Conflicts, HoursEditor, hoursDraft, intervalsOf, weekDraft, weekOf } from "./ScheduleEditor";
import { SubTabs } from "../../layout/SectionTabs";

// Only types whose modules work are offered (§ 4.1.9).
const CONTEXT_TYPES = AVAILABLE_CONTEXTS;

/** § 4.1.9: only the applications connected to the company — by the company itself in the catalog
 * of applications (decision of 16.11.2026) or by the platform administrator. */
function connected(company: { modules?: string[] }, type: string): boolean {
  return !company.modules || company.modules.includes(type);
}

export function useLocations() {
  const company = useCompany();
  return useApi<{ locations: Location[] }>(
    ["locations", company.public_id],
    `/c/${company.public_id}/locations`,
  );
}

/** The two pages of the tab «Locations» (customer's decision of 28.12.2026): the locations and,
 * apart from them, the applications to choose from. The second one is for whoever may change the
 * settings of the company (PROPOSAL): only they switch the applications on. */
export function LocationsViews({ current }: { current: "locations" | "apps" }) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  if (!useCan()("company.settings")) return null;
  return (
    <div className="tabs-bar">
      <SubTabs
                section="locations_views"
        label={t("company.tab_locations")}
        items={[
          ["locations", t("company.tab_locations")],
          ["apps", t("company.tab_apps")],
        ]}
        value={current}
        onChange={(key) => navigate(companyPath(company, `/company/${key}`))}
      />
    </div>
  );
}

/** Tab «Locations» of the company (customer's decisions of 28.12.2026): in the card of a location
 * its applications are marked — among the ones the company has switched on in the catalog, the
 * second page of the same tab. */
export function LocationsPage() {
  const { t } = useTranslation();
  const can = useCan();
  // The search of the section (customer's decision of 13.12.2026).
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  return (
    <div className="page full">
      <CompanyTabs
        current="locations"
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      <SubBar
        main={<LocationsViews current="locations" />}
        end={
          can("location.create") ? (
            <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
              <button type="button" className="secondary" onClick={() => setAdding(true)}>
                {t("locations.create_title")}
              </button>
            </div>
          ) : null
        }
      />
      <LocationsEditor creation={false} q={q} />
      {adding ? (
        <Modal wide title={t("locations.create_title")} onClose={() => setAdding(false)}>
          <CreateLocationForm bare onDone={() => setAdding(false)} />
        </Modal>
      ) : null}
    </div>
  );
}

/** The cards of the locations with their applications (§ 4.1–4.4, § 22.1.5–22.1.6): the tab and
 * the step of the setup wizard. `creation={false}`: the list only — the button «New location»
 * stands elsewhere on the page. */
export function LocationsEditor({
  createOpen = false,
  creation = true,
  q = "",
}: {
  createOpen?: boolean;
  creation?: boolean;
  q?: string;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const locations = useLocations();
  const all = locations.data?.locations ?? [];
  const needle = q.trim().toLowerCase();
  // By the name, the address and the applications that work there.
  const found = all.filter((location) =>
    [
      location.name,
      location.address,
      ...location.contexts.filter((c) => c.state === "enabled").map((c) => t(`contexts.${c.type}`)),
    ].some((text) => text.toLowerCase().includes(needle)),
  );
  return (
    <>
      {locations.isLoading ? <Loading /> : null}
      <ErrorMessage error={locations.error as ApiError | null} />
      <div className="location-cards">
        {found.map((location) => (
          <LocationCard key={location.id} location={location} />
        ))}
      </div>
      {locations.data && all.length === 0 ? <p className="muted">{t("locations.none")}</p> : null}
      {all.length && found.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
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
  const offered = CONTEXT_TYPES.filter((type) => connected(company, type));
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
          <span>{t("locations.apps")}</span>
          {offered.map((type) => (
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
          {offered.length ? null : <NoApps />}
          <p className="muted small">{t("locations.apps_hint")}</p>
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

/** The company has no application yet: nothing to mark in a location. */
function NoApps() {
  const { t } = useTranslation();
  const company = useCompany();
  const may = useCan()("company.settings");
  return (
    <p className="muted small">
      {t("locations.company_no_apps")}{" "}
      {may ? <Link to={companyPath(company, "/company/apps")}>{t("locations.choose_apps")}</Link> : null}
    </p>
  );
}

/** What an application still needs to be ready (§ 4.3.1), and where it is set up. A warehouse
 * needs nothing. */
const SETUP: Partial<Record<ContextType, { text: string; path: string }>> = {
  rental: { text: "locations.app_needs_rental", path: "/rentals/tariffs" },
  service: { text: "locations.app_needs_work", path: "/service?tab=catalog" },
  tyres: { text: "locations.app_needs_work", path: "/tyres?tab=prices" },
};

/** The card of a location (customer's decisions of 28.12.2026): its name, address and hours, and
 * the applications of the company — a mark switches one on in this location. What the company has
 * not switched on is not here. The pencil in the right upper corner opens the page of the
 * location (customer's decision of 04.12.2026). Whoever may not switch them sees only what works
 * here. */
function LocationCard({ location }: { location: Location }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefresh();
  const base = `/c/${company.public_id}/locations/${location.id}`;
  const add = useCommand<{ type: string }, unknown>(`${base}/contexts`);
  const state = useCommand<{ id: string; action: string }, unknown>(
    (body) => `${base}/contexts/${body.id}/${body.action}`,
  );
  // § 23.5.3 (block 14): the applications of a location have a right of their own.
  const manages = can("location.contexts.manage");
  const deactivated = location.state === "deactivated";
  const rows = CONTEXT_TYPES.map((type) => {
    const context = location.contexts.find((c) => c.type === type);
    return { type, context, on: context?.state === "enabled" };
  }).filter((row) => row.on || (!deactivated && manages && connected(company, row.type)));
  const pending = add.pending || state.pending;

  async function toggle({ type, context, on }: (typeof rows)[number]) {
    for (const command of [add, state]) command.clearError();
    // The former context is switched on again with its history (§ 4.1.7).
    const done = context
      ? await state.run({ id: context.id, action: on ? "disable" : "enable" })
      : await add.run({ type });
    if (done !== null) await refresh();
  }

  return (
    <section className="card location-card" aria-label={location.name}>
      <div className="tile-head">
        <h3>{location.name}</h3>
        {location.state !== "active" ? (
          <span className="badge warn">{t(`locations.state_${location.state}`)}</span>
        ) : null}
        <span className="block-edit">
          {/* A link: the windows of the locations hear it — a window on a computer, the page
              on a phone (customer's decision of 01.01.2027). */}
          <Link
            className="icon-button"
            to={companyPath(company, `/company/locations/${location.id}`)}
            title={t("common.edit")}
            aria-label={t("common.edit")}
          >
            <Icon name="edit" size={18} />
          </Link>
        </span>
      </div>
      {/* The location has no hours of its own — they are those of its applications (customer's
          decision of 01.01.2027), so the card names only the address. */}
      {location.address ? <p className="muted small">{location.address}</p> : null}
      <Refusal error={add.error ?? state.error} />
      {rows.length ? null : manages && !deactivated ? (
        <NoApps />
      ) : (
        <p className="muted small">{t("locations.no_apps")}</p>
      )}
      {rows.map((row) => {
        const { type, context, on } = row;
        const id = `app-${location.id}-${type}`;
        const setup = SETUP[type];
        return (
          <div key={type} className={on ? "app-row" : "app-row off"}>
            <Icon name={CONTEXT_ICONS[type]} size={22} />
            <div>
              <label htmlFor={manages ? id : undefined}>{t(`contexts.${type}`)}</label>
              {/* What an application does is told on the tab «Applications»; the line stays, empty,
                  so that every row of every card is of one height (customer's remark of 31.12.2026). */}
              <div className="muted small app-note">
                {!on ? null : context?.ready ? (
                  t("locations.app_ready")
                ) : setup ? (
                  <>
                    {t(setup.text)}{" "}
                    {manages ? (
                      <Link to={companyPath(company, setup.path)}>{t("locations.app_set_up")}</Link>
                    ) : null}
                  </>
                ) : (
                  t("locations.not_ready")
                )}
              </div>
            </div>
            {manages ? (
              <input
                id={id}
                type="checkbox"
                // The marks of every card have the same captions: each is named with its location.
                aria-label={`${t(`contexts.${type}`)} — ${location.name}`}
                checked={on}
                disabled={pending}
                onChange={() => void toggle(row)}
              />
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

/** The location's own page: name, time zone, address, schedule, deactivation and deletion
 * (§ 4.1–4.4). Its applications are marked in its card on the tab «Locations» (customer's
 * decision of 28.12.2026). */
export function LocationPage() {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const id = useCardId();
  const frame = useCardFrame();
  const locations = useLocations();
  const location = locations.data?.locations.find((l) => l.id === id);
  return (
    <div className="page">
      {/* In a window the way back is its cross. */}
      {frame ? null : (
        <p>
          <Link to={companyPath(company, "/company/locations")}>← {t("company.tab_locations")}</Link>
        </p>
      )}
      {locations.isLoading ? <Loading /> : null}
      {locations.data && !location ? <p className="muted">{t("locations.not_found")}</p> : null}
      {location ? <LocationForm location={location} editable={can("location.edit")} /> : null}
    </div>
  );
}

function LocationForm({ location, editable }: { location: Location; editable: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const frame = useCardFrame();
  const refresh = useRefresh();
  const base = `/c/${company.public_id}/locations/${location.id}`;
  const [form, setForm] = useState({
    name: location.name,
    timezone: location.timezone ?? "",
    address: location.address,
  });
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState(() => hoursDraft(location));
  const [conflicts, setConflicts] = useState<ScheduleConflict[]>([]);
  const update = useCommand<Record<string, unknown>, unknown>(base, "PATCH");
  type Saved = { location: Location; conflicts?: ScheduleConflict[] };
  const setWeek = useCommand<{ id: string; weekly: Record<string, ScheduleInterval[]>; expected_version: number }, Saved>(
    (body) => `${base}/contexts/${body.id}/schedule`,
    "PUT",
  );
  const setDates = useCommand<{ exceptions: Location["schedule"]["exceptions"]; expected_version: number }, Saved>(
    `${base}/schedule`,
    "PUT",
  );
  const state = useCommand<{ action: string; expected_version: number }, unknown>(
    (body) => `${base}/${body.action}`,
  );
  const remove = useCommand<Record<string, never>, unknown>(base, "DELETE");
  const deactivated = location.state === "deactivated";
  const hoursEditable = editable && !deactivated;
  // Whether the location has history is known when it is opened: with history it goes only to
  // the archive (§ 4.4.1), so «Delete» is offered only for one that can be deleted (customer's
  // decision of 02.01.2027).
  const check = useApi<{ location: Location; has_history: boolean }>(
    ["location-history", company.public_id, location.id, location.version],
    base,
    editable,
  );
  const withHistory = Boolean(check.data?.has_history) || remove.error?.code === "LOCATION_HAS_HISTORY";
  const error =
    update.error ??
    setWeek.error ??
    setDates.error ??
    state.error ??
    (remove.error?.code === "LOCATION_HAS_HISTORY" ? null : remove.error);

  /** One button saves it all (customer's decision of 01.01.2027): the name, the time zone and
   * the address, then the week of every application that is changed, then the special days.
   * What is not changed is not sent. The future operations that fall outside the new hours are
   * shown after it (§ 22.1.6). */
  async function save(event: FormEvent) {
    event.preventDefault();
    setConflicts([]);
    const changes: Record<string, unknown> = { expected_version: location.version };
    if (form.name !== location.name) changes.name = form.name;
    if (form.timezone && form.timezone !== location.timezone) changes.timezone = form.timezone;
    if (form.address !== location.address) changes.address = form.address;
    if (Object.keys(changes).length > 1 && (await update.run(changes)) === null) return;
    let found: ScheduleConflict[] = [];
    if (hoursEditable) {
      for (const app of location.contexts) {
        const weekly = weekOf(draft.weeks[app.id] ?? weekDraft(app.schedule.own?.weekly));
        if (JSON.stringify(weekly) === JSON.stringify(weekOf(weekDraft(app.schedule.own?.weekly)))) continue;
        const done = await setWeek.run({ id: app.id, weekly, expected_version: app.schedule.version });
        if (done === null) return void (await refresh());
        found = [...found.filter((x) => x.context_type !== app.type), ...(done.conflicts ?? [])];
      }
      const exceptions = draft.dates.map((x) => ({ date: x.date, intervals: intervalsOf(x.day) }));
      if (JSON.stringify(exceptions) !== JSON.stringify(location.schedule.exceptions)) {
        const done = await setDates.run({ exceptions, expected_version: location.schedule.version });
        if (done === null) return void (await refresh());
        // The special days are common: the answer names the conflicts of every application.
        found = done.conflicts ?? found;
      }
    }
    setConflicts(found);
    await refresh();
  }

  async function run<T>(command: { run: (body: T) => Promise<unknown> }, body: T) {
    if ((await command.run(body)) !== null) await refresh();
  }

  const badge = (
    <span className={`badge ${location.state === "active" ? "ok" : "warn"}`}>{t(`locations.state_${location.state}`)}</span>
  );
  const hours = (
    // § 4.2.3, § 22.1.6 (block 16 B), customer's decisions of 01.01.2027: the week of every
    // application, the special days of the location.
    <HoursEditor location={location} draft={draft} onChange={setDraft} editable={hoursEditable} />
  );
  if (!editable)
    return (
      <Card>
        <h2>
          {location.name} {badge}
        </h2>
        {location.address ? <p className="muted">{location.address}</p> : null}
        {hours}
      </Card>
    );
  return (
    <Card>
      {/* The window is named by the location itself: its name is changed where it stands, the
          address takes the rest of the line; then the time zone, then the hours (customer's
          remarks of 01.01.2027). */}
      <form className="location-form" onSubmit={save}>
        <div className="location-head">
          {/* Signed like the time zone under them (customer's remark of 02.01.2027). */}
          <Field label={t("locations.name")}>
            <input className="location-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("locations.address")}>
            <input className="location-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
        </div>
        <div className="location-zone">
          <Field label={t("companies.timezone")}>
            <TimeZoneSelect value={form.timezone} onChange={(timezone) => setForm({ ...form, timezone })} emptyLabel="—" />
          </Field>
          {badge}
        </div>
        {hours}
        <Conflicts conflicts={conflicts} timeZone={location.timezone ?? company.timezone ?? "UTC"} />
        <div className="location-end">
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
                            if (frame) frame.close();
                            else navigate(companyPath(company, "/company/locations"));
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
              <button type="submit" disabled={update.pending || setWeek.pending || setDates.pending}>
                {t("common.save")}
              </button>
              {/* «To the archive» stands beside «Save»; a location in the archive is brought
                  back by «Restore». Both can be undone, so nothing is asked. */}
              <button
                type="button"
                className="secondary"
                disabled={state.pending}
                onClick={() => void run(state, { action: deactivated ? "restore" : "deactivate", expected_version: location.version })}
              >
                {t(deactivated ? "locations.restore" : "locations.deactivate")}
              </button>
              {check.data && !withHistory ? (
                <button type="button" className="secondary" onClick={() => setAsking(true)}>
                  {t("locations.delete_button")}
                </button>
              ) : null}
            </div>
          )}
        </div>
      </form>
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

/** The page of a location in the path of a link. */
const LOCATION_CARD = /\/company\/locations\/([0-9a-f]{8}-[0-9a-f-]{27})$/;

/** A link to a location — the pencil of its card, its name in the settings of an application —
 * opens it in a window over the page it is pressed on; on a phone it leads to the page
 * (customer's decision of 01.01.2027). The sign beside the title leads to the page. */
export function LocationWindows({ children }: { children: ReactNode }) {
  return (
    <LinkWindows pattern={LOCATION_CARD} render={(id, onClose) => <LocationWindow key={id} id={id} onClose={onClose} />}>
      {children}
    </LinkWindows>
  );
}

function LocationWindow({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const open = useCallback(() => undefined, []);
  // The window is named by its location, and the name is changed in the window itself
  // (customer's remark of 01.01.2027), so the title is not drawn twice.
  const name = useLocations().data?.locations.find((l) => l.id === id)?.name;
  return (
    <Modal
      wide
      quietTitle
      title={name || t("locations.window_title")}
      onClose={onClose}
      beside={
        // `data-page`: this link is not heard by the windows — it leads to the page.
        <Link
          className="icon-button head-icon"
          data-page=""
          to={companyPath(company, `/company/locations/${id}`)}
          title={t("cards.open_page")}
          aria-label={t("cards.open_page")}
        >
          <Icon name="open_page" size={16} />
        </Link>
      }
    >
      <div className="card-in-window" data-testid="location-window">
        <CardFrame id={id} asked="" open={open} close={onClose}>
          <LocationPage />
        </CardFrame>
      </div>
    </Modal>
  );
}
