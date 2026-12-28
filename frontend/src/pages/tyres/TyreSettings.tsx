import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import type { Location, TyreCatalog, TyrePost, TyreSurcharge, TyreVehicleType } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, IconButton, Loading, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { useTyreCatalog } from "./hooks";
import { useCatalogRefresh } from "./Prices";
import { SubTabs } from "../../layout/SectionTabs";

type List = "posts" | "types" | "special" | "radii";

/** What the tyre fitting is set up with: the posts of the locations, the columns and the lines of
 * the table of prices, the special tyres. */
export function TyreSettings({ places, q }: { places: Location[]; q: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const catalog = useTyreCatalog();
  const [params, setParams] = useSearchParams();
  const lists: List[] = [
    ...(can("tyres.policy.manage") ? (["posts"] as List[]) : []),
    ...(can("tyres.catalog") ? (["types", "special", "radii"] as List[]) : []),
  ];
  const list = lists.find((key) => key === params.get("list")) ?? lists[0];
  return (
    <>
      <InSubBar>
        <div className="tabs-bar">
          <SubTabs
                section="tyre_settings"
            label={t("tyres.tab_settings")}
            items={lists.map((key): [List, string] => [key, t(`tyres.settings_${key}`)])}
            value={list ?? "posts"}
            onChange={(key) => setParams({ tab: "settings", ...(key === lists[0] ? {} : { list: key }) })}
          />
        </div>
      </InSubBar>
      {catalog.isLoading ? <Loading /> : null}
      <ErrorMessage error={catalog.error as never} />
      {catalog.data && list === "posts" ? <Posts catalog={catalog.data} places={places} q={q} /> : null}
      {catalog.data && list === "types" ? <Entries path="vehicle-types" extra="wheels" entries={catalog.data.vehicle_types} q={q} /> : null}
      {catalog.data && list === "special" ? <Entries path="surcharges" extra="percent" entries={catalog.data.surcharges} q={q} /> : null}
      {catalog.data && list === "radii" ? <Radii key={catalog.data.radii_version} catalog={catalog.data} /> : null}
    </>
  );
}

type Entry = TyrePost | TyreVehicleType | TyreSurcharge;
type Extra = "wheels" | "percent";

function named(entry: { name: string }, q: string): boolean {
  return entry.name.toLowerCase().includes(q.trim().toLowerCase());
}

function sorted<E extends Entry>(entries: E[]): E[] {
  return [...entries.filter((e) => e.state === "active"), ...entries.filter((e) => e.state === "archived")];
}

/** The posts of each location with the tyre fitting; without posts the visits go with no place. */
function Posts({ catalog, places, q }: { catalog: TyreCatalog; places: Location[]; q: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const [editing, setEditing] = useState<{ place: Location; post?: TyrePost } | null>(null);
  const of = (place: Location) => sorted(catalog.posts.filter((p) => p.location_id === place.id));
  const shown = places.filter((l) => named(l, q) || of(l).some((p) => named(p, q)));
  return (
    <>
      <p className="muted small">{t("tyres.posts_hint")}</p>
      {places.length > 0 && shown.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      <div className="post-places">
        {shown.map((place) => (
          <section key={place.id} className="card" aria-label={place.name}>
            <div className="order-contents-head">
              <div>
                <h2>
                  <Link to={companyPath(company, `/company/locations/${place.id}`)}>{place.name}</Link>
                </h2>
              </div>
              <div className="actions">
                <button type="button" className="secondary small" aria-label={`${t("tyres.add_post")}: ${place.name}`} onClick={() => setEditing({ place })}>
                  {t("tyres.add_post")}
                </button>
              </div>
            </div>
            {of(place).length === 0 ? <p className="muted">{t("tyres.no_posts")}</p> : null}
            {of(place)
              .filter((p) => named(place, q) || named(p, q))
              .map((post) => (
                <Row key={post.id} entry={post} onEdit={() => setEditing({ place, post })} />
              ))}
          </section>
        ))}
      </div>
      {editing ? (
        <EntryWindow
          key={editing.post?.id ?? "new"}
          path="posts"
          entry={editing.post}
          title={`${editing.post?.name ?? t("tyres.new_post")} — ${editing.place.name}`}
          body={{ location_id: editing.place.id }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function Row({ entry, note, onEdit }: { entry: Entry; note?: string; onEdit: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="list-link catalog-row">
      <div>
        <strong>{entry.name}</strong> {entry.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
        {note ? <div className="muted small">{note}</div> : null}
      </div>
      <IconButton icon="edit" label={`${t("common.edit")}: ${entry.name}`} onClick={onEdit} />
    </div>
  );
}

/** The types of the vehicles, or the special tyres. */
function Entries({ path, extra, entries, q }: { path: "vehicle-types" | "surcharges"; extra: Extra; entries: (TyreVehicleType | TyreSurcharge)[]; q: string }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<TyreVehicleType | TyreSurcharge | "new" | null>(null);
  const shown = sorted(entries).filter((e) => named(e, q));
  const words = extra === "wheels" ? "types" : "special";
  return (
    <section className="card tyre-entries">
      <div className="order-contents-head">
        <h2>{t(`tyres.settings_${words}`)}</h2>
        <div className="actions">
          <button type="button" className="secondary small" onClick={() => setEditing("new")}>
            {t("common.add")}
          </button>
        </div>
      </div>
      <p className="muted small">{t(`tyres.${words}_hint`)}</p>
      {entries.length === 0 ? <p className="muted">{t(`tyres.${words}_none`)}</p> : null}
      {entries.length > 0 && shown.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {shown.map((entry) => (
        <Row
          key={entry.id}
          entry={entry}
          note={"percent" in entry ? `+${entry.percent} %` : t("tyres.wheels_count", { count: entry.wheels })}
          onEdit={() => setEditing(entry)}
        />
      ))}
      {editing ? (
        <EntryWindow
          key={editing === "new" ? "new" : editing.id}
          path={path}
          extra={extra}
          entry={editing === "new" ? undefined : editing}
          title={editing === "new" ? t(`tyres.${words}_new`) : editing.name}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function EntryWindow({
  path,
  extra,
  entry,
  title,
  body,
  onClose,
}: {
  path: "posts" | "vehicle-types" | "surcharges";
  extra?: Extra;
  entry?: Entry;
  title: string;
  /** What a new one needs besides its fields. */
  body?: Record<string, unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useCatalogRefresh();
  const url = `/c/${company.public_id}/tyres/${path}`;
  const save = useCommand<Record<string, unknown>, unknown>(entry ? `${url}/${entry.id}` : url, entry ? "PATCH" : "POST");
  const [name, setName] = useState(entry?.name ?? "");
  const [number, setNumber] = useState(!entry ? (extra === "wheels" ? "4" : "") : "percent" in entry ? entry.percent : "wheels" in entry ? String(entry.wheels) : "");

  async function run(fields: Record<string, unknown>) {
    const result = await save.run(entry ? { ...fields, expected_version: entry.version } : { ...body, ...fields });
    if (!result) return;
    await refresh();
    onClose();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const value = number.trim().replace(",", ".");
    void run({ name: name.trim(), ...(extra === "wheels" ? { wheels: Number(value) } : extra === "percent" ? { percent: value } : {}) });
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("tyres.name")}>
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Field>
        {extra ? (
          <Field label={t(`tyres.${extra}`)}>
            <input inputMode={extra === "wheels" ? "numeric" : "decimal"} value={number} onChange={(e) => setNumber(e.target.value)} />
          </Field>
        ) : null}
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !name.trim() || (extra !== undefined && !number.trim())}>
            {entry ? t("common.save") : t("common.add")}
          </button>
          {entry ? (
            <button type="button" className="secondary" disabled={save.pending} onClick={() => void run({ archived: entry.state === "active" })}>
              {t(entry.state === "active" ? "service.archive" : "service.restore")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

/** The lines of the table of prices. A radius taken off is not offered any more; its prices stay
 * and come back with it. */
function Radii({ catalog }: { catalog: TyreCatalog }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useCatalogRefresh();
  const save = useCommand<Record<string, unknown>, unknown>(`/c/${company.public_id}/tyres/radii`, "PUT");
  const [added, setAdded] = useState("");
  async function put(radii: string[]) {
    const result = await save.run({ radii, expected_version: catalog.radii_version });
    if (!result) return;
    setAdded("");
    await refresh();
  }
  const value = added.trim().replace(/^r/i, "").replace(",", ".");
  return (
    <section className="card tyre-entries">
      <h2>{t("tyres.settings_radii")}</h2>
      <p className="muted small">{t("tyres.radii_hint")}</p>
      <ul className="chips tyre-radii" aria-label={t("tyres.settings_radii")}>
        {catalog.radii.map((r) => (
          <li key={r} className="chip">
            R{r}
            <IconButton icon="close" label={t("tyres.radius_off", { radius: r })} disabled={save.pending || catalog.radii.length === 1} onClick={() => void put(catalog.radii.filter((x) => x !== r))} />
          </li>
        ))}
      </ul>
      <form
        className="tyre-radius-form"
        onSubmit={(event) => {
          event.preventDefault();
          void put([...catalog.radii, value]);
        }}
      >
        <Field label={t("tyres.radius_new")}>
          <input inputMode="decimal" value={added} maxLength={5} onChange={(e) => setAdded(e.target.value)} />
        </Field>
        <button type="submit" className="secondary" disabled={save.pending || !value || catalog.radii.includes(value)}>
          {t("common.add")}
        </button>
      </form>
      <ErrorMessage error={save.error} />
    </section>
  );
}
