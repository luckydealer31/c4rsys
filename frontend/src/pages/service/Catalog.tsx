import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router";

import type { ServiceRate, ServiceWork } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, IconButton, Loading, Modal, UnconfiguredConfirm } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { useLocations } from "../settings/LocationsPage";
import { GroupsWindow, Sets } from "./CatalogSets";
import { Fits } from "./FitCatalog";
import { named, serviceLocations, useCatalogPrices, useServiceRates, useServiceWorks, useSystemWorks, useWorkGroups, workTerms } from "./hooks";
import { groupWorks } from "./sets";
import { SubTabs } from "../../layout/SectionTabs";
import { currencies } from "../../time";

/** The old address of the catalog: it is a tab of «Service» now (customer's decision of
 * 13.12.2026). */
export function ServiceCatalogPage() {
  const company = useCompany();
  return <Navigate to={companyPath(company, "/service?tab=catalog")} replace />;
}

type CatalogList = "works" | "sets" | "rates" | "fits";

/** The tab «Catalogs» of «Service» (customer's decision of 25.12.2026): the works, their sets,
 * the hourly rates (§ 16.1.1–16.1.5; decisions С-1, С-2) and what suits each model, each under a tab of its own, as the
 * catalog of «Rental» is. The list stands in the address. `q` — the search of the section, by
 * the name. */
export function ServiceCatalog({ q = "" }: { q?: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  // The rates are seen by whoever sets them, as before.
  const lists: CatalogList[] = ["works", "sets", ...(can("service.catalog") ? (["rates"] as CatalogList[]) : []), "fits"];
  const list = lists.find((key) => key === params.get("list")) ?? "works";
  return (
    <>
      <InSubBar>
        <div className="tabs-bar">
          <SubTabs
                section="service_catalog"
            label={t("service.tab_catalog")}
            items={lists.map((key) => [key, t(`service.list_${key}`)] as [CatalogList, string])}
            value={list}
            onChange={(key) => setParams({ tab: "catalog", ...(key === "works" ? {} : { list: key }) })}
          />
        </div>
      </InSubBar>
      {list === "works" ? <Works q={q} /> : null}
      {list === "sets" ? <Sets q={q} /> : null}
      {list === "rates" ? <Rates q={q} /> : null}
      {list === "fits" ? <Fits q={q} /> : null}
    </>
  );
}

/** The works by their groups; the buttons of the list stand in the line of its tabs. */
function Works({ q }: { q: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.slice(0, 2);
  const can = useCan();
  const works = useServiceWorks();
  const groups = useWorkGroups();
  const [shown, setShown] = useState<ServiceWork | "new" | "groups" | null>(null);
  const listed = (works.data?.works ?? []).filter((work) => named(work, q));
  const grouped = groupWorks(listed, groups.data?.groups ?? []);
  const may = can("service.catalog");
  const prices = useCatalogPrices();
  const close = () => setShown(null);
  return (
    <>
      {may ? (
        <InSubBar end>
          <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
            <button type="button" className="secondary" onClick={() => setShown("new")}>
              {t("service.new_work")}
            </button>
            <button type="button" className="secondary" onClick={() => setShown("groups")}>
              {t("service.groups")}
            </button>
          </div>
        </InSubBar>
      ) : null}
      {works.isLoading ? <Loading /> : null}
      {works.data?.works.length === 0 ? <p className="muted">{t("service.no_works")}</p> : null}
      {works.data?.works.length && listed.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      <div data-testid="work-catalog">
        {grouped.map((g) => (
          <section key={g.id ?? ""} className="card" data-testid="work-group">
            {grouped.length > 1 || g.id ? <h2>{g.name ?? t("service.no_group")}</h2> : null}
            {g.works.map((work) => (
              <div key={work.id} className="list-link catalog-row">
                <div>
                  <strong>{work.name}</strong>{" "}
                  {work.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
                  <div className="muted small">
                    {[
                      workTerms(work, t, prices),
                      work.system_names ? t("service.linked_to", { name: work.system_names[lang] ?? work.system_work }) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                {may ? <IconButton icon="edit" label={`${t("common.edit")}: ${work.name}`} onClick={() => setShown(work)} /> : null}
              </div>
            ))}
          </section>
        ))}
      </div>
      {shown === "groups" ? <GroupsWindow onClose={close} /> : null}
      {shown === "new" || (shown && typeof shown === "object") ? (
        <WorkForm work={shown === "new" ? undefined : shown} onDone={close} />
      ) : null}
    </>
  );
}

/** A work chosen from the system reference is linked at once (§ 16.1.1); a fixed price or norm
 * hours × the rate; price and hours may stay empty — not known yet (§ 16.1.5). */
function WorkForm({ work, onDone }: { work?: ServiceWork; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const system = useSystemWorks();
  const groups = useWorkGroups();
  const [groupId, setGroupId] = useState(work?.group_id ?? "");
  const [name, setName] = useState(work?.name ?? "");
  const [systemWork, setSystemWork] = useState(work?.system_work ?? "");
  const [pricing, setPricing] = useState<ServiceWork["pricing"]>(work?.pricing ?? "fixed");
  const [priceValue, setPrice] = useState(work?.price ? String(Number(work.price)) : "");
  const [hours, setHours] = useState(work?.hours ? String(Number(work.hours)) : "");
  const [rate, setRate] = useState(work?.rate ? String(Number(work.rate)) : "");
  // A new work is offered in the main currency and another may be chosen; a work keeps the
  // currency it was made in (customer's decision of 30.12.2026).
  const [currency, setCurrency] = useState(work?.currency ?? company.main_currency ?? "");
  const save = useCommand<Record<string, unknown>, { work: ServiceWork }>(
    work ? `/c/${company.public_id}/service/works/${work.id}` : `/c/${company.public_id}/service/works`,
    work ? "PATCH" : "POST",
  );
  const archive = useCommand<Record<string, unknown>, { work: ServiceWork }>(
    `/c/${company.public_id}/service/works/${work?.id ?? ""}/${work?.state === "archived" ? "restore" : "archive"}`,
  );
  const lang = i18n.language.slice(0, 2);
  const number = (value: string) => value.trim().replace(",", ".") || null;

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["service-works", company.public_id] });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body: Record<string, unknown> = {
      name,
      group_id: groupId || null,
      system_work: systemWork || null,
      pricing,
      price: pricing === "fixed" ? number(priceValue) : null,
      hours: pricing === "hours" ? number(hours) : null,
      rate: pricing === "hours" ? number(rate) : null,
    };
    if (work) body.expected_version = work.version;
    else if (currency) body.currency = currency;
    const result = await save.run(body);
    if (result) {
      await refresh();
      onDone();
    }
  }

  function pick(code: string) {
    setSystemWork(code);
    const found = system.data?.system_works.find((w) => w.code === code);
    if (found && !name.trim()) setName(found.names[lang] ?? found.names.en ?? "");
  }

  return (
    <Modal roomy title={work ? t("service.edit_work") : t("service.new_work")} onClose={onDone}>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Field label={t("service.system_work")} hint={t("service.system_work_hint")}>
            <select value={systemWork} onChange={(e) => pick(e.target.value)}>
              <option value="">{t("service.own_work")}</option>
              {(system.data?.system_works ?? []).map((w) => (
                <option key={w.code} value={w.code}>
                  {w.names[lang] ?? w.names.en}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("tariffs.name")}>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {groups.data?.groups.length ? (
            <Field label={t("service.group")}>
              <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                <option value="">{t("service.no_group")}</option>
                {groups.data.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
        <div className="row">
          <Field label={t("service.pricing")}>
            <select value={pricing} onChange={(e) => setPricing(e.target.value as ServiceWork["pricing"])}>
              <option value="fixed">{t("service.pricing_fixed")}</option>
              <option value="hours">{t("service.pricing_hours")}</option>
            </select>
          </Field>
          {pricing === "fixed" ? (
            <Field label={`${t("service.price")}, ${currency}`} hint={t("service.price_later")}>
              <input inputMode="decimal" value={priceValue} onChange={(e) => setPrice(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label={t("service.hours")} hint={t("service.price_later")}>
                <input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
              </Field>
              <Field label={`${t("service.own_rate")}, ${currency}`} hint={t("service.own_rate_hint")}>
                <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
              </Field>
            </>
          )}
          {work ? null : (
            <Field label={t("service.currency")}>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {currencies().map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <ErrorMessage error={save.error ?? archive.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !name.trim()}>
            {work ? t("common.save") : t("service.add_work")}
          </button>
          {work ? (
            <>
              <UnconfiguredConfirm
                error={archive.error}
                pending={archive.pending}
                onConfirm={() =>
                  void archive.run({ expected_version: work.version, confirm_unconfigured: true }).then(async (r) => {
                    if (r) {
                      await refresh();
                      onDone();
                    }
                  })
                }
              />
              <button
                type="button"
                className="secondary"
                disabled={archive.pending}
                onClick={() =>
                  void archive.run({ expected_version: work.version }).then(async (r) => {
                    if (r) {
                      await refresh();
                      onDone();
                    }
                  })
                }
              >
                {work.state === "archived" ? t("service.restore") : t("service.archive")}
              </button>
            </>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

/** The hourly rate: of a work → of the location → of the company (§ 16.1.2). Each line says what
 * is in force there; the rate is set in a window. */
function Rates({ q }: { q: string }) {
  const { t } = useTranslation();
  const locations = useLocations();
  const rates = useServiceRates();
  const [editing, setEditing] = useState<RateOf | null>(null);
  const of = (locationId: string | null) => rates.data?.rates.find((r) => r.location_id === locationId);
  const lines: RateOf[] = [
    { id: null, name: t("service.company_rate"), current: of(null) },
    ...serviceLocations(locations.data?.locations)
      .filter((l) => named(l, q))
      .map((l) => ({ id: l.id, name: l.name, current: of(l.id) })),
  ];
  const company = of(null);
  return (
    <>
      {rates.isLoading || locations.isLoading ? <Loading /> : null}
      <p className="muted small">{t("service.rates_hint")}</p>
      {rates.data && locations.data ? (
        <section className="card" data-testid="service-rates">
          {lines.map((line) => {
            const inherited = !line.current && line.id !== null && company;
            return (
              <div key={line.id ?? ""} className="list-link catalog-row">
                <div>
                  <strong>{line.name}</strong>
                  <div className="muted small">
                    {line.current ? <RateText rate={line.current} /> : inherited ? <RateText rate={company} /> : t("service.rate_none")}
                    {inherited ? ` · ${t("service.rate_inherited")}` : ""}
                  </div>
                </div>
                <IconButton icon="edit" label={`${t("common.edit")}: ${line.name}`} onClick={() => setEditing(line)} />
              </div>
            );
          })}
        </section>
      ) : null}
      {editing ? <RateWindow of={editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

/** A line of the rates: the company (`id` is null) or a service location. */
type RateOf = { id: string | null; name: string; current?: ServiceRate };

function RateText({ rate }: { rate: ServiceRate }) {
  const { t } = useTranslation();
  return <>{t("service.rate_per_hour", { sum: Number(rate.rate), currency: rate.currency })}</>;
}

function RateWindow({ of, onClose }: { of: RateOf; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(of.current ? String(Number(of.current.rate)) : "");
  // A new rate is offered in the main currency and another may be chosen; a rate that is set
  // keeps its currency (customer's decision of 30.12.2026).
  const [currency, setCurrency] = useState(of.current?.currency ?? company.main_currency ?? "");
  const save = useCommand<Record<string, unknown>, { rates: ServiceRate[] }>(`/c/${company.public_id}/service/rates`, "PUT");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await save.run({
      location_id: of.id,
      rate: value.trim().replace(",", ".") || null,
      ...(of.current || !currency ? {} : { currency }),
    });
    if (!result) return;
    await queryClient.invalidateQueries({ queryKey: ["service-rates", company.public_id] });
    onClose();
  }
  return (
    <Modal title={of.name} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field
          label={`${t("service.rate_hour")}, ${currency}`}
          hint={t(of.id === null ? "service.rate_empty_company" : "service.rate_empty_location")}
        >
          <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        {of.current ? null : (
          <Field label={t("service.currency")}>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies().map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </Field>
        )}
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending}>
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
