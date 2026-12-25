import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";

import type { Location, ServicePost, ServiceRate, ServiceWork } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, IconButton, Loading, Modal, UnconfiguredConfirm } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { ServiceActCard } from "../documents/Requirements";
import { useLocations } from "../settings/LocationsPage";
import { GroupsWindow, SetsCard } from "./CatalogSets";
import {
  serviceLocations,
  useServicePosts,
  useServiceRates,
  useServiceWorks,
  useSystemWorks,
  useWorkGroups,
  useWorkSets,
  workTerms,
} from "./hooks";
import { groupWorks } from "./sets";

/** Catalog of service works, hourly rates and posts (§ 16.1.1–16.1.5, § 16.3; decisions С-1,
 * С-2). */
/** The old address of the catalog: it is a tab of «Service» now (customer's decision of
 * 13.12.2026). */
export function ServiceCatalogPage() {
  const company = useCompany();
  return <Navigate to={companyPath(company, "/service?tab=catalog")} replace />;
}

/** The tab «Catalog of works» of «Service»; `q` — the search of the section, by the name. */
export function ServiceCatalog({ q = "" }: { q?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.slice(0, 2);
  const can = useCan();
  const works = useServiceWorks();
  const groups = useWorkGroups();
  const sets = useWorkSets();
  const locations = useLocations();
  const [shown, setShown] = useState<ServiceWork | "new" | "groups" | null>(null);
  const places = serviceLocations(locations.data?.locations);
  const needle = q.trim().toLowerCase();
  const fits = (item: { name: string }) => !needle || item.name.toLowerCase().includes(needle);
  const listed = (works.data?.works ?? []).filter(fits);
  const grouped = groupWorks(listed, groups.data?.groups ?? []);
  const may = can("service.catalog");
  const close = () => setShown(null);
  return (
    <>
      {sets.data && works.data?.works.length ? (
        <SetsCard sets={sets.data.sets.filter(fits)} empty={sets.data.sets.length === 0} />
      ) : null}
      <section className="card" data-testid="work-catalog">
        <div className="order-contents-head">
          <h2>{t("service.works")}</h2>
          {may ? (
            <div className="actions">
              <button type="button" className="secondary small" onClick={() => setShown("groups")}>
                {t("service.groups")}
              </button>
              <button type="button" className="secondary small" onClick={() => setShown("new")}>
                + {t("service.new_work")}
              </button>
            </div>
          ) : null}
        </div>
        {works.isLoading ? <Loading /> : null}
        {works.data?.works.length === 0 ? <p className="muted">{t("service.no_works")}</p> : null}
        {works.data?.works.length && listed.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        {grouped.map((g) => (
          <div key={g.id ?? ""} data-testid="work-group">
            {grouped.length > 1 || g.id ? <h3>{g.name ?? t("service.no_group")}</h3> : null}
            {g.works.map((work) => (
              <div key={work.id} className="list-link catalog-row">
                <div>
                  <strong>{work.name}</strong>{" "}
                  {work.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
                  <div className="muted small">
                    {workTerms(work, t)}
                    {work.system_names ? ` · ${t("service.linked_to", { name: work.system_names[lang] ?? work.system_work })}` : ""}
                  </div>
                </div>
                {may ? <IconButton icon="edit" label={`${t("common.edit")}: ${work.name}`} onClick={() => setShown(work)} /> : null}
              </div>
            ))}
          </div>
        ))}
      </section>
      {shown === "groups" ? <GroupsWindow onClose={close} /> : null}
      {shown === "new" || (shown && typeof shown === "object") ? (
        <WorkForm work={shown === "new" ? undefined : shown} onDone={close} />
      ) : null}
      {may ? <Rates places={places} /> : null}
      {can("service.policy.manage") ? <Posts places={places} /> : null}
      {can("service.policy.manage") ? <ServiceActCard /> : null}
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
            <Field label={`${t("service.price")}, ${company.main_currency ?? ""}`} hint={t("service.price_later")}>
              <input inputMode="decimal" value={priceValue} onChange={(e) => setPrice(e.target.value)} />
            </Field>
          ) : (
            <>
              <Field label={t("service.hours")} hint={t("service.price_later")}>
                <input inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />
              </Field>
              <Field label={`${t("service.own_rate")}, ${company.main_currency ?? ""}`} hint={t("service.own_rate_hint")}>
                <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
              </Field>
            </>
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

/** The hourly rate: of a work → of the location → of the company (§ 16.1.2). */
function Rates({ places }: { places: Location[] }) {
  const { t } = useTranslation();
  const rates = useServiceRates();
  const of = (locationId: string | null) => rates.data?.rates.find((r) => r.location_id === locationId);
  return (
    <Card title={t("service.rates")}>
      <p className="muted small">{t("service.rates_hint")}</p>
      {rates.isLoading ? <Loading /> : null}
      {rates.data ? (
        <>
          <RateRow label={t("service.company_rate")} locationId={null} current={of(null)} />
          {places.map((l) => (
            <RateRow key={l.id} label={l.name} locationId={l.id} current={of(l.id)} />
          ))}
        </>
      ) : null}
    </Card>
  );
}

function RateRow({ label, locationId, current }: { label: string; locationId: string | null; current?: ServiceRate }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(current ? String(Number(current.rate)) : "");
  const save = useCommand<Record<string, unknown>, { rates: ServiceRate[] }>(`/c/${company.public_id}/service/rates`, "PUT");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await save.run({ location_id: locationId, rate: value.trim().replace(",", ".") || null });
    if (result) await queryClient.invalidateQueries({ queryKey: ["service-rates", company.public_id] });
  }
  return (
    <form className="row" onSubmit={submit}>
      <Field label={`${label}, ${company.main_currency ?? ""}`}>
        <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
      <div className="actions">
        <button type="submit" className="secondary" disabled={save.pending}>
          {t("common.save")}
        </button>
      </div>
      <ErrorMessage error={save.error} />
    </form>
  );
}

/** Posts are optional; the general zone exists by itself (§ 16.3.1–16.3.2). */
function Posts({ places }: { places: Location[] }) {
  const { t } = useTranslation();
  const posts = useServicePosts();
  return (
    <Card title={t("service.posts")}>
      <p className="muted small">{t("service.posts_hint")}</p>
      {posts.isLoading ? <Loading /> : null}
      {places.map((l) => (
        <div key={l.id} style={{ marginBottom: 12 }}>
          <h3>{l.name}</h3>
          <ul>
            {(posts.data?.posts ?? [])
              .filter((p) => p.location_id === l.id)
              .map((p) => (
                <PostRow key={p.id} post={p} />
              ))}
          </ul>
          <NewPost locationId={l.id} />
        </div>
      ))}
    </Card>
  );
}

function PostRow({ post }: { post: ServicePost }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const change = useCommand<Record<string, unknown>, { post: ServicePost }>(
    `/c/${company.public_id}/service/posts/${post.id}`,
    "PATCH",
  );
  const archived = post.state === "archived";
  return (
    <li>
      {post.name} {archived ? <span className="badge">{t("tariffs.archived")}</span> : null}{" "}
      <button
        type="button"
        className="secondary small"
        disabled={change.pending}
        onClick={() =>
          void change.run({ archived: !archived, expected_version: post.version }).then(async (r) => {
            if (r) await queryClient.invalidateQueries({ queryKey: ["service-posts", company.public_id] });
          })
        }
      >
        {archived ? t("service.restore") : t("service.archive")}
      </button>
      <ErrorMessage error={change.error} />
    </li>
  );
}

function NewPost({ locationId }: { locationId: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const create = useCommand<Record<string, unknown>, { post: ServicePost }>(`/c/${company.public_id}/service/posts`);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await create.run({ location_id: locationId, name });
    if (result) {
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["service-posts", company.public_id] });
    }
  }
  return (
    <form className="row" onSubmit={submit}>
      <Field label={t("service.post_name")}>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="actions">
        <button type="submit" className="secondary" disabled={create.pending || !name.trim()}>
          {t("service.add_post")}
        </button>
      </div>
      <ErrorMessage error={create.error} />
    </form>
  );
}
