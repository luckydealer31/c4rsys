import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { ApiError } from "../../api/client";
import type { Company, ContextType, OwnApp } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { APPS, APP_ORDERS, APP_SHOWS, arranged, lines, type AppOrder, type AppShow } from "../../apps";
import { Icon } from "../../components/icons";
import { Avatar } from "../../components/images";
import { ErrorMessage, Loading, Modal } from "../../components/ui";
import { AVAILABLE_CONTEXTS, CONTEXT_ICONS } from "../../contexts";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { CompanyTabs } from "../../layout/CompanyTabs";
import { BarPick, SubBar } from "../../layout/SubBar";
import { SectionSearch } from "../search/SearchPage";
import { LocationsViews, useLocations } from "../settings/LocationsPage";
import { OwnAppForm, OwnAppWindow, useMayOwnApps } from "./OwnApps";

/** The catalog of applications (§ 4.1.9): the company switches on the ones it needs, and only
 * those are offered in the cards of its locations. */
export function AppsPage() {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  // What the catalog shows and in what order (customer's decision of 28.12.2026).
  const [show, setShow] = useState<AppShow>("all");
  const [order, setOrder] = useState<AppOrder>("name");
  const mayAdd = useMayOwnApps();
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
        main={<LocationsViews current="apps" />}
        end={
          <div className="section-actions app-picks">
            <BarPick label={t("apps.show")} value={show} onChange={(value) => setShow(value as AppShow)}>
              {APP_SHOWS.map((key) => (
                <option key={key} value={key}>
                  {t(`apps.show_${key}`)}
                </option>
              ))}
            </BarPick>
            <BarPick label={t("apps.order")} value={order} onChange={(value) => setOrder(value as AppOrder)}>
              {APP_ORDERS.map((key) => (
                <option key={key} value={key}>
                  {t(`apps.order_${key}`)}
                </option>
              ))}
            </BarPick>
            {mayAdd ? (
              <button type="button" className="secondary" onClick={() => setAdding(true)}>
                {t("own_apps.add")}
              </button>
            ) : null}
          </div>
        }
      />
      {adding ? <OwnAppForm onClose={() => setAdding(false)} /> : null}
      <p className="muted">{t("apps.intro")}</p>
      <AppsEditor q={q} show={show} order={order} catalog />
    </div>
  );
}

/** The applications that work, each switched on for the company or not; also a step of the setup
 * wizard (§ 22.1.3). Where one works is marked afterwards, in the location. The cards are of one
 * form and one size in a grid; a press opens the window with everything about the application;
 * what is not made yet is not shown (customer's decisions of 28.12.2026). `catalog`: with the
 * links to the locations — the wizard has a step for those — and with the company's own
 * applications among the others (§ 25.7.4). */
export function AppsEditor({
  q = "",
  show = "all",
  order = "name",
  catalog = false,
}: {
  q?: string;
  show?: AppShow;
  order?: AppOrder;
  catalog?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const may = useCan()("company.settings");
  const mayOwn = useMayOwnApps();
  const client = useQueryClient();
  const locations = useLocations();
  const connect = useCommand<{ module: ContextType; locations: string[] }, { company: Company }>(
    (body) => `/c/${company.public_id}/modules/${body.module}/connect`,
  );
  const disconnect = useCommand<{ module: ContextType }, { company: Company }>(
    (body) => `/c/${company.public_id}/modules/${body.module}/disconnect`,
  );
  const own = useCommand<{ app: string; enabled: boolean; expected_version: number }, { app: OwnApp }>(
    (body) => `/c/${company.public_id}/own-apps/${body.app}`,
    "PATCH",
  );
  // An application of c4rsys by its type, one of the company's own by its ID.
  const [opened, setOpened] = useState<string | null>(null);

  if (!locations.data) return <Loading />;
  const all = locations.data.locations;
  const pending = connect.pending || disconnect.pending || own.pending;
  const ownApps = catalog ? (company.own_apps ?? []) : [];
  const needle = q.trim().toLowerCase();
  const isOn = (type: ContextType) => (company.modules ?? []).includes(type);
  const found = arranged(
    [
      ...AVAILABLE_CONTEXTS.map((type) => ({
        type,
        app: null,
        on: isOn(type),
        name: t(`contexts.${type}`),
        about: t(`apps.about_${type}`),
        updated: APPS[type].releases[0].date,
      })),
      ...ownApps.map((app) => ({
        type: null,
        app,
        on: app.enabled,
        name: app.name,
        about: app.description,
        updated: app.updated_at.slice(0, 10),
      })),
    ].filter(({ name, about }) => [name, about].some((text) => text.toLowerCase().includes(needle))),
    show,
    order,
    i18n.language,
  );

  const clear = () => {
    connect.clearError();
    disconnect.clearError();
    own.clearError();
  };

  async function toggle(module: ContextType, on: boolean) {
    clear();
    const done = on ? await disconnect.run({ module }) : await connect.run({ module, locations: [] });
    if (!done) {
      // The cards keep their size: a refusal is told in the window of the application.
      setOpened(module);
      return;
    }
    for (const key of ["company", "locations", "readiness"])
      await client.invalidateQueries({ queryKey: [key, company.public_id] });
  }

  async function toggleOwn(app: OwnApp) {
    clear();
    const done = await own.run({ app: app.id, enabled: !app.enabled, expected_version: app.version });
    if (!done) setOpened(app.id);
    await client.invalidateQueries({ queryKey: ["company", company.public_id] });
  }

  const switchOf = (allowed: boolean, name: string, on: boolean, onToggle: () => void) =>
    allowed ? (
      <AppSwitch on={on} name={name} disabled={pending} onToggle={onToggle} />
    ) : on ? (
      <span className="badge ok">{t("apps.enabled")}</span>
    ) : null;

  /** What the card and the window of an own application share. */
  const ownParts = (app: OwnApp) => ({
    open: app.enabled ? <Link to={companyPath(company, `/apps/${app.id}`)}>{t("own_apps.open")}</Link> : null,
    button: switchOf(mayOwn, app.name, app.enabled, () => void toggleOwn(app)),
  });

  const parts = (type: ContextType) => {
    const on = isOn(type);
    const name = t(`contexts.${type}`);
    const working = all
      .filter((location) => location.contexts.some((c) => c.type === type && c.state === "enabled"))
      .map((location) => location.name)
      .join(", ");
    return {
      type,
      on,
      name,
      where: !on ? null : working ? (
        working
      ) : catalog ? (
        <Link to={companyPath(company, "/company/locations")}>{t("apps.mark")}</Link>
      ) : (
        t("apps.no_locations")
      ),
      working: Boolean(working),
      button: switchOf(may, name, on, () => void toggle(type, on)),
    };
  };
  const openedApp = ownApps.find((app) => app.id === opened);
  const openedType = AVAILABLE_CONTEXTS.find((type) => type === opened);
  const close = () => {
    clear();
    setOpened(null);
  };

  return (
    <>
      <div className="app-cards">
        {found.map(({ type, app, on, name, about }) => {
          const { where, working, button } = app
            ? { ...ownParts(app), where: ownParts(app).open, working: false }
            : parts(type);
          return (
            <section key={type ?? app.id} className={on ? "card app-card" : "card app-card off"} aria-label={name}>
              <div className="app-head">
                {app ? (
                  <Avatar file={null} name={name} size={44} square />
                ) : (
                  <span className="app-icon">
                    <Icon name={CONTEXT_ICONS[type]} size={26} />
                  </span>
                )}
                <div>
                  <h3 title={name}>{name}</h3>
                  <span className="muted small">{app ? t("own_apps.only_yours") : APPS[type].developer}</span>
                </div>
              </div>
              <p className="app-about">{about}</p>
              <p className="muted small app-where">
                {working ? `${t("apps.works_in")}: ` : null}
                {where}
              </p>
              <div className="actions">
                {button}
                <button
                  type="button"
                  className="link app-more"
                  aria-label={`${t("apps.more")}: ${name}`}
                  onClick={() => {
                    clear();
                    setOpened(type ?? app.id);
                  }}
                >
                  {t("apps.more")}
                </button>
              </div>
            </section>
          );
        })}
      </div>
      {found.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {openedType ? (
        <AppWindow {...parts(openedType)} error={connect.error ?? disconnect.error} onClose={close} />
      ) : null}
      {openedApp ? (
        <OwnAppWindow app={openedApp} {...ownParts(openedApp)} may={mayOwn} error={own.error} onClose={close} />
      ) : null}
    </>
  );
}

/** One button that both tells and does (customer's decision of 28.12.2026): «Switch on», then
 * «On», which under the pointer or the focus of the keyboard becomes «Switch off». A finger has
 * nothing to hover with: its first press shows «Switch off», the second one does it, a press
 * anywhere else takes it back (PROPOSAL). Just switched on, it says «On» until the pointer comes
 * again, so a double press does not undo itself. */
function AppSwitch({
  on,
  name,
  disabled,
  onToggle,
}: {
  on: boolean;
  name: string;
  disabled: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const elsewhere = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setReady(false);
    };
    document.addEventListener("pointerdown", elsewhere);
    return () => document.removeEventListener("pointerdown", elsewhere);
  }, [ready]);
  const shown = !on ? "connect" : ready ? "disconnect" : "enabled";
  return (
    <button
      ref={ref}
      type="button"
      className={`app-switch ${shown}`}
      // The buttons of every card have the same words: each is named with its application.
      aria-label={`${t(`apps.${shown}`)}: ${name}`}
      disabled={disabled}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setReady(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setReady(false);
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) setReady(true);
      }}
      onBlur={() => setReady(false)}
      onClick={() => {
        if (on && !ready) {
          setReady(true);
          return;
        }
        setReady(false);
        onToggle();
      }}
    >
      {/* All the words lie one over another: the button is of one width whatever it says. */}
      {(["connect", "enabled", "disconnect"] as const).map((key) => (
        <span key={key} aria-hidden={key !== shown}>
          {key === "enabled" ? <Icon name="check" size={16} /> : null}
          {t(`apps.${key}`)}
        </span>
      ))}
    </button>
  );
}

/** Everything about an application (customer's decision of 28.12.2026), as in a store of
 * applications: what it does, the developer, the version with its day and what it brought. */
function AppWindow({
  type,
  on,
  name,
  where,
  button,
  error,
  onClose,
}: {
  type: ContextType;
  on: boolean;
  name: string;
  where: ReactNode;
  button: ReactNode;
  error: ApiError | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { developer, releases } = APPS[type];
  const day = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(value));
  return (
    <Modal roomy title={name} onClose={onClose}>
      <div className={on ? "app-window" : "app-window off"}>
        <div className="app-top">
          <span className="app-icon">
            <Icon name={CONTEXT_ICONS[type]} size={34} />
          </span>
          <p>{t(`apps.about_${type}`)}</p>
          {button}
        </div>
        <ErrorMessage error={error} />
        <dl className="facts">
          <dt>{t("apps.developer")}</dt>
          <dd>{developer}</dd>
          <dt>{t("apps.version")}</dt>
          <dd>{releases[0].version}</dd>
          <dt>{t("apps.updated")}</dt>
          <dd>{day(releases[0].date)}</dd>
          {on ? (
            <>
              <dt>{t("apps.works_in")}</dt>
              <dd>{where}</dd>
            </>
          ) : null}
        </dl>
        <h3>{t("apps.description")}</h3>
        <p>{t(`apps.details_${type}`)}</p>
        <h3>{t("apps.features")}</h3>
        <ul>
          {lines(t(`apps.features_${type}`)).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <h3>{t("apps.news")}</h3>
        {releases.map((release) => (
          <div key={release.version}>
            <p className="muted small">{`${t("apps.version")} ${release.version} · ${day(release.date)}`}</p>
            <ul>
              {lines(t(`apps.news_${type}_${release.key}`)).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Modal>
  );
}
