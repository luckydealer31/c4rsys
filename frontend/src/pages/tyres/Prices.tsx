import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import type { Location, TyreCatalog, TyreWork } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, IconButton, Loading, Modal, Switch, UnconfiguredConfirm } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { SubTabs } from "../../layout/SectionTabs";
import { BarPick, InSubBar } from "../../layout/SubBar";
import { useFirstTab } from "../../layout/tabOrder";
import { useTyreCatalog } from "./hooks";
import { cellKey, changedCells, tableOf } from "./table";

/** The works and what they cost (customer's decision of 26.12.2026): a line for each radius, a
 * column for each type of vehicle the company has made. The table is common for the company; a
 * location may put its own price over it. The works are tabs in the line under the tabs of the
 * section, the table is as wide as the page (customer's decision of 29.12.2026). */
export function Prices({ places, q }: { places: Location[]; q: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const company = useCompany();
  const catalog = useTyreCatalog();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<TyreWork | "new" | null>(null);
  // The archived works are not shown until they are switched on, as in the catalog of the rental;
  // an address that names one shows them at once.
  const [switched, setSwitched] = useState<boolean | null>(null);
  // The works are of the company, and so is their order.
  const section = `tyre_works_${company.public_id.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
  const firstWork = useFirstTab(section);
  const may = can("tyres.catalog");
  const data = catalog.data;
  if (!data) return catalog.isLoading ? <Loading /> : <ErrorMessage error={catalog.error as never} />;
  const place = places.find((l) => l.id === params.get("of")) ?? null;
  const text = q.trim().toLowerCase();
  const listed = data.works.filter((work) => work.name.toLowerCase().includes(text));
  const asked = data.works.find((w) => w.id === params.get("work"));
  const archived = switched ?? asked?.state === "archived";
  // The archived ones stand after the others.
  const works = [
    ...listed.filter((w) => w.state === "active"),
    ...(archived ? listed.filter((w) => w.state === "archived") : []),
  ];
  const opened = works.some((w) => w.id === asked?.id) ? asked?.id : firstWork(works.map((w) => w.id));
  const chosen = works.find((w) => w.id === opened);
  const put = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const empty = data.works.length === 0 && data.vehicle_types.length === 0;
  return (
    <>
      {data.works.length ? (
        <InSubBar>
          <div className="tabs-bar own-tabs">
            <SubTabs
              section={section}
              label={t("tyres.works")}
              items={works.map((work) => [work.id, work.name, work.state === "archived" ? t("tariffs.archived") : undefined])}
              value={chosen?.id ?? ""}
              onChange={(id) => put("work", id)}
            />
            {data.works.some((w) => w.state === "archived") ? (
              <div className="tabs-after">
                <Switch name={t("rentals.catalog_archived")} checked={archived} onChange={setSwitched}>
                  {t("rentals.catalog_archived")}
                </Switch>
              </div>
            ) : null}
          </div>
        </InSubBar>
      ) : null}
      {may || places.length > 1 ? (
        <InSubBar end>
          {places.length > 1 ? (
            <BarPick label={t("tyres.prices_of")} value={place?.id ?? ""} onChange={(value) => put("of", value)}>
              <option value="">{t("tyres.prices_company")}</option>
              {places.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </BarPick>
          ) : null}
          {may ? (
            <div className="section-actions">
              <button type="button" className="secondary" onClick={() => setEditing("new")}>
                {t("tyres.add_work")}
              </button>
            </div>
          ) : null}
        </InSubBar>
      ) : null}
      {empty ? <Starter may={may} /> : null}
      {!empty && works.length === 0 ? (
        <p className="muted">{t(!data.works.length ? "tyres.no_works" : text ? "rentals.none_found" : "tyres.works_archived")}</p>
      ) : null}
      {chosen ? (
        <Table
          // What was typed belongs to one work of one place, and to the prices it was typed over.
          key={`${chosen.id}/${place?.id ?? ""}`}
          catalog={data}
          work={chosen}
          place={place}
          may={may}
          onEdit={() => setEditing(chosen)}
        />
      ) : null}
      {editing ? (
        <WorkWindow
          work={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onMade={(id) => put("work", id)}
          // Put away, it leaves the line as the archived ones do; switched on, they stay.
          onArchived={() => (switched ? undefined : put("work", ""))}
        />
      ) : null}
    </>
  );
}

export function useCatalogRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(["tyre-catalog", "readiness", "locations"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}

/** The company has only switched the application on: the usual types and works are put at once,
 * without prices — the prices are its own. */
function Starter({ may }: { may: boolean }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const refresh = useCatalogRefresh();
  const fill = useCommand<{ language: string }, unknown>(`/c/${company.public_id}/tyres/starter`);
  return (
    <section className="card">
      <h2>{t("tyres.starter_title")}</h2>
      <p>{t(may ? "tyres.starter_text" : "tyres.no_works")}</p>
      <ErrorMessage error={fill.error} />
      {may ? (
        <div className="actions">
          <button type="button" disabled={fill.pending} onClick={() => void fill.run({ language: i18n.language.slice(0, 2) }).then((r) => (r ? refresh() : undefined))}>
            {t("tyres.starter_fill")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function Table({ catalog, work, place, may, onEdit }: { catalog: TyreCatalog; work: TyreWork; place: Location | null; may: boolean; onEdit: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useCatalogRefresh();
  const save = useCommand<Record<string, unknown>, { changed: number }>(`/c/${company.public_id}/tyres/prices`, "PUT");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const types = catalog.vehicle_types.filter((x) => x.state === "active");
  const { rows, own, common } = tableOf(catalog, work, place?.id ?? null);
  const cells = changedCells(typed, own);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!cells.length) return;
    const result = await save.run({ work_id: work.id, location_id: place?.id ?? null, cells });
    // Somebody else may have changed the same price meanwhile: it is shown as it is now.
    await refresh();
    if (!result) return;
    setTyped({});
    setSaved(true);
  }
  return (
    <form className="card" onSubmit={submit} aria-label={work.name}>
      <div className="order-contents-head">
        <h2>
          {work.name} {work.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
        </h2>
        {may ? <IconButton icon="edit" label={`${t("common.edit")}: ${work.name}`} onClick={onEdit} /> : null}
      </div>
      <p className="muted small">
        {[
          t(work.kind === "complex" ? "tyres.price_for_complex" : "tyres.price_for_wheel"),
          work.surcharged ? null : t("tyres.not_surcharged"),
          place ? t("tyres.place_hint") : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      {types.length === 0 ? <p className="muted">{t("tyres.no_types")}</p> : null}
      {catalog.prices === null ? <p className="muted">{t("tyres.prices_hidden")}</p> : null}
      {types.length && catalog.prices ? (
        // A region of its own scrolls sideways, so it takes the focus of the keyboard.
        <div className="tyre-table" tabIndex={0} role="region" aria-label={t("tyres.prices_table", { work: work.name })}>
          <table>
            <thead>
              <tr>
                <th>{t("tyres.radius")}</th>
                {types.map((x) => (
                  <th key={x.id}>{x.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((radius) => (
                <tr key={radius ?? ""}>
                  <th scope="row">{radius === null ? t("tyres.any_radius") : `R${radius}`}</th>
                  {types.map((x) => {
                    const key = cellKey(x.id, radius);
                    const value = typed[key] ?? own.get(key) ?? "";
                    const inherited = place ? common.get(key) : undefined;
                    return (
                      <td key={x.id}>
                        {may ? (
                          <input
                            inputMode="decimal"
                            aria-label={`${x.name}, ${radius === null ? t("tyres.any_radius") : `R${radius}`}`}
                            value={value}
                            placeholder={inherited ?? ""}
                            onChange={(e) => {
                              setSaved(false);
                              setTyped({ ...typed, [key]: e.target.value });
                            }}
                          />
                        ) : (
                          value || <span className="muted">{inherited ?? "—"}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <ErrorMessage error={save.error} />
      {may && types.length ? (
        <div className="actions">
          <button type="submit" disabled={save.pending || cells.length === 0}>
            {t("tyres.save_prices")}
          </button>
          <span className="muted small" role="status">
            {saved ? t("common.saved") : cells.length ? t("tyres.changed", { count: cells.length }) : ""}
          </span>
        </div>
      ) : null}
    </form>
  );
}

function WorkWindow({
  work,
  onClose,
  onMade,
  onArchived,
}: {
  work: TyreWork | null;
  onClose: () => void;
  onMade: (id: string) => void;
  onArchived: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useCatalogRefresh();
  const path = `/c/${company.public_id}/tyres/works`;
  const save = useCommand<Record<string, unknown>, { entry: { id: string } }>(work ? `${path}/${work.id}` : path, work ? "PATCH" : "POST");
  const [name, setName] = useState(work?.name ?? "");
  const [kind, setKind] = useState<TyreWork["kind"]>(work?.kind ?? "complex");
  const [byRadius, setByRadius] = useState(work?.by_radius ?? true);
  const [surcharged, setSurcharged] = useState(work?.surcharged ?? true);
  const [asked, setAsked] = useState<Record<string, unknown>>({});

  async function run(body: Record<string, unknown>) {
    setAsked(body);
    const result = await save.run(work ? { ...body, expected_version: work.version } : body);
    if (!result) return;
    await refresh();
    if (!work) onMade(result.entry.id);
    if (body.archived === true) onArchived();
    onClose();
  }
  const fields = { name: name.trim(), kind, by_radius: byRadius, surcharged };
  return (
    <Modal title={work ? work.name : t("tyres.new_work")} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(fields);
        }}
      >
        <Field label={t("tyres.work_name")}>
          <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
        </Field>
        <fieldset className="intake-records">
          <legend>{t("tyres.how_priced")}</legend>
          {(["complex", "wheel"] as const).map((key) => (
            <label key={key}>
              <input type="radio" name="kind" checked={kind === key} onChange={() => setKind(key)} /> {t(`tyres.priced_${key}`)}
            </label>
          ))}
        </fieldset>
        <label>
          <input type="checkbox" checked={byRadius} onChange={() => setByRadius(!byRadius)} /> {t("tyres.by_radius")}
        </label>
        <label>
          <input type="checkbox" checked={surcharged} onChange={() => setSurcharged(!surcharged)} /> {t("tyres.surcharged")}
        </label>
        {save.error?.code === "CONTEXT_WOULD_BE_UNCONFIGURED" ? (
          <UnconfiguredConfirm error={save.error} pending={save.pending} onConfirm={() => void run({ ...asked, confirm_unconfigured: true })} />
        ) : (
          <ErrorMessage error={save.error} />
        )}
        <div className="actions">
          <button type="submit" disabled={save.pending || !name.trim()}>
            {work ? t("common.save") : t("tyres.add_work")}
          </button>
          {work ? (
            <button type="button" className="secondary" disabled={save.pending} onClick={() => void run({ archived: work.state === "active" })}>
              {t(work.state === "active" ? "service.archive" : "service.restore")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}
