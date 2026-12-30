import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api, ApiError, downloadFile } from "../../api/client";
import { useApi } from "../../api/queries";
import type { VehicleOptions } from "../../api/types";
import { Card, ErrorMessage, Field, Loading } from "../../components/ui";
import { InSubBar } from "../../layout/SubBar";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { employeeName, useEmployees } from "../settings/EmployeesPage";
import { useLocations } from "../settings/LocationsPage";
import { useServicePosts, useSystemWorks } from "../service/hooks";
import { useTariffs } from "../tariffs/TariffsPage";
import { useVehicles } from "../vehicles/VehiclesPage";
import { toLocalInput, zoneShort } from "../../time";
import { ListPick } from "../../components/ListPick";
import { SpanControl } from "../../components/SpanControl";

export type ReportBlock = {
  code: string;
  section: string;
  unit: "count" | "money" | "accounts" | "hours" | "minutes" | "percent" | "table";
  value: number | string | { amount: string; currency: string; missing: string[] } | null;
  rows: Record<string, string | number | boolean | null>[];
  area: { whole: boolean; locations: string[] } | null;
  accounts: string[] | null;
  warehouses?: string[] | null;
  link: string | null;
};

type Report = {
  dashboard: string;
  filters: { start: string; end: string; zone: string; location_id: string | null };
  main_currency: string | null;
  blocks: ReportBlock[];
};

export type ReportFilters = {
  start: string;
  end: string;
  tz: string;
  location: string;
  vehicle: string;
  /** § 21.2.2, § 21.2.5: one context of a location; applied to the blocks of its type. */
  context?: string;
  /** The application alone, whatever the location (customer's remark of 30.12.2026). */
  app?: string;
  /** § 21.4.1: category (the kind of the vehicle) and tariff. */
  category?: string;
  tariff?: string;
  /** § 21.7.1: post, work of the system reference, executor and order number. */
  post?: string;
  work?: string;
  executor?: string;
  order?: string;
};

const EMPTY_FILTERS: ReportFilters = { start: "", end: "", tz: "", location: "", vehicle: "" };

/** Extra filters of the starter dashboards that have them. */
function RentalFilters({ value, onChange }: { value: ReportFilters; onChange: (next: ReportFilters) => void }) {
  const { t } = useTranslation();
  const options = useApi<VehicleOptions>(["vehicle-options"], "/catalog/vehicle-options");
  const tariffs = useTariffs();
  return (
    <>
      <Field label={t("reports.category")}>
        <select value={value.category ?? ""} onChange={(e) => onChange({ ...value, category: e.target.value })}>
          <option value="">{t("reports.all_categories")}</option>
          {(options.data?.vehicle_types ?? []).map((code) => (
            <option key={code} value={code}>
              {t(`vehicles.type_${code}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("reports.tariff")}>
        <select value={value.tariff ?? ""} onChange={(e) => onChange({ ...value, tariff: e.target.value })}>
          <option value="">{t("reports.all_tariffs")}</option>
          {(tariffs.data?.tariffs ?? []).map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

function ServiceFilters({ value, onChange }: { value: ReportFilters; onChange: (next: ReportFilters) => void }) {
  const { t, i18n } = useTranslation();
  const posts = useServicePosts();
  const works = useSystemWorks();
  const employees = useEmployees();
  const locations = useLocations();
  const placeName = (id: string) => (locations.data?.locations ?? []).find((l) => l.id === id)?.name ?? "";
  // The posts of the chosen location; with none chosen — every post, with its location written.
  // A location without posts has no choice of them (customer's remark of 31.12.2026).
  const shown = (posts.data?.posts ?? []).filter((p) => !value.location || p.location_id === value.location);
  return (
    <>
      {shown.length ? (
        <Field label={t("reports.post")}>
          <select value={value.post ?? ""} onChange={(e) => onChange({ ...value, post: e.target.value })}>
            <option value="">{t("reports.all_posts")}</option>
            {shown.map((p) => (
              <option key={p.id} value={p.id}>
                {value.location ? p.name : `${placeName(p.location_id)} · ${p.name}`}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label={t("reports.executor")}>
        <select value={value.executor ?? ""} onChange={(e) => onChange({ ...value, executor: e.target.value })}>
          <option value="">{t("reports.all_executors")}</option>
          {(employees.data?.employees ?? [])
            .filter((x) => x.state === "active")
            .map((x) => (
              <option key={x.id} value={x.id}>
                {employeeName(x, t)}
              </option>
            ))}
        </select>
      </Field>
      {/* The works are many: their list is short and scrolled, not as high as the screen. */}
      <ListPick
        label={t("reports.system_work")}
        all={t("reports.all_works")}
        value={value.work ?? ""}
        onChange={(work) => onChange({ ...value, work })}
        options={(works.data?.system_works ?? []).map((w) => ({ id: w.code, name: w.names[i18n.language] ?? w.names.en ?? w.code }))}
      />
      {/* No number of an order here: an order is looked at in the order itself (customer's
          decision of 31.12.2026). */}
    </>
  );
}

export function metricLabel(t: (key: string) => string, code: string): string {
  return t(`reports.metric_${code.replaceAll(".", "_")}`);
}

/** Period, zone and location of a report (§ 21.1.2, § 21.2.2, § 21.2.7). */
function FilterBar({
  code,
  value,
  onChange,
}: {
  code: string;
  value: ReportFilters;
  onChange: (next: ReportFilters) => void;
}) {
  const { t } = useTranslation();
  const locations = useLocations();
  const vehicles = useVehicles();
  const company = useCompany();
  const today = toLocalInput(new Date(), company.timezone ?? "UTC").slice(0, 10);
  // The applications that work in the company, each once, in the order of the first met.
  const apps = [...new Set((locations.data?.locations ?? []).flatMap((l) => l.contexts.map((c) => c.type)))];
  return (
    // The choices have no names written over them: each says what it is by its words; the
    // names stay for the screen reader. The time zone is the one of the company and is not
    // chosen here (customer's remarks of 30.12.2026).
    <div className="row report-filters no-print">
      {/* The days are chosen as in the schedule of the rental (customer's decision of
          30.12.2026): a day, a week or a month with the arrows, or a period of the calendar. They stand
          first, in a place of one width: the choices after them do not jump (31.12.2026). */}
      <SpanControl from={value.start} to={value.end} today={today} onDates={(start, end) => onChange({ ...value, start, end })} />
      <Field label={t("reports.location")}>
        <select value={value.location} onChange={(e) => onChange({ ...value, location: e.target.value, post: "" })}>
          <option value="">{t("reports.all_locations")}</option>
          {(locations.data?.locations ?? []).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </Field>
      {/* The application is chosen by itself: the location has a choice of its own and is not
          written here again (customer's remark of 30.12.2026). */}
      {/* Only where the applications stand together: the dashboard of an application is of that
          application alone (customer's remark of 31.12.2026). */}
      {code === "overview" ? (
        <Field label={t("reports.app")}>
          <select value={value.app ?? ""} onChange={(e) => onChange({ ...value, app: e.target.value })}>
            <option value="">{t("reports.all_apps")}</option>
            {apps.map((type) => (
              <option key={type} value={type}>
                {t(`contexts.${type}`)}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {code === "rental" ? <RentalFilters value={value} onChange={onChange} /> : null}
      {code === "service" ? <ServiceFilters value={value} onChange={onChange} /> : null}
      {/* One vehicle is not a matter of the overview of the company (customer's remark of
          30.12.2026). */}
      {code !== "overview" ? (
        <Field label={t("reports.vehicle")}>
          <select value={value.vehicle} onChange={(e) => onChange({ ...value, vehicle: e.target.value })}>
            <option value="">{t("reports.all_vehicles")}</option>
            {(vehicles.data?.vehicles ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
    </div>
  );
}

function cellText(t: (key: string) => string, key: string, value: string | number | boolean | null): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? t("reports.yes") : "";
  if (key === "state") return t(`reports.value_${String(value)}`);
  if (key === "expense_kind") return t(`reports.expense_${String(value)}`);
  return String(value);
}

function BlockTable({ block }: { block: ReportBlock }) {
  const { t } = useTranslation();
  if (!block.rows.length) return <div className="muted">{t("reports.no_data")}</div>;
  const keys = Object.keys(block.rows[0] ?? {}).filter((k) => !k.endsWith("_id"));
  return (
    // A table wider than its card is scrolled from the keyboard too.
    <div style={{ overflowX: "auto" }} role="group" tabIndex={0} aria-label={metricLabel(t, block.code)}>
      <table className="small">
        <thead>
          <tr>
            {keys.map((k) => (
              <th key={k}>{t(`reports.col_${k}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, index) => (
            <tr key={index}>
              {keys.map((k) => (
                <td key={k}>{cellText(t, k, row[k] ?? null)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockValue({ block }: { block: ReportBlock }) {
  const { t } = useTranslation();
  if (block.unit === "table") return <BlockTable block={block} />;
  if (block.unit === "hours" || block.unit === "minutes" || block.unit === "percent") {
    if (block.value === null) return <div className="metric">{t("reports.no_data")}</div>;
    return <div className="metric">{String(block.value)} {t(`reports.unit_${block.unit}`)}</div>;
  }
  if (block.unit === "count") {
    return (
      <div>
        <div className="metric">{block.value === null ? t("reports.no_data") : String(block.value)}</div>
        {block.rows.length ? (
          <div className="small muted">{block.rows.map((r) => `${t(`reports.part_${String(r.part)}`)}: ${r.count}`).join(", ")}</div>
        ) : null}
      </div>
    );
  }
  if (block.unit === "money") {
    const main = block.value && typeof block.value === "object" ? block.value : null;
    if (!block.rows.length && !main) return <div className="metric">{block.value === 0 ? "0" : t("reports.no_data")}</div>;
    return (
      <div>
        {block.rows.map((r) => (
          <div key={String(r.currency)} className="metric">
            {r.amount} {r.currency}
          </div>
        ))}
        {!block.rows.length ? <div className="metric">0</div> : null}
        {main && block.rows.some((r) => r.currency !== main.currency) ? (
          <div className="small muted">
            {t("reports.in_main", { amount: main.amount, currency: main.currency })}
            {main.missing.length ? ` · ${t("reports.without_rate", { currencies: main.missing.join(", ") })}` : ""}
          </div>
        ) : null}
      </div>
    );
  }
  const total = block.value && typeof block.value === "object" ? block.value : null;
  return (
    <div>
      {total ? (
        <div className="metric">
          {total.amount} {total.currency}
          {total.missing.length ? <span className="muted small"> · {t("reports.without_rate", { currencies: total.missing.join(", ") })}</span> : null}
        </div>
      ) : null}
      {block.rows.map((r) => (
        <div key={String(r.name)} className="small">
          {r.name}: {r.balance} {r.currency}
        </div>
      ))}
    </div>
  );
}

function areaText(t: (key: string, o?: Record<string, unknown>) => string, block: ReportBlock): string | null {
  if (block.accounts) return t("reports.area_accounts", { names: block.accounts.join(", ") });
  if (block.warehouses) return t("reports.area_warehouses", { names: block.warehouses.join(", ") });
  if (block.area && !block.area.whole) return t("reports.area_locations", { names: block.area.locations.join(", ") });
  return null;
}

/** A starter dashboard: blocks the employee may see, export to XLSX and print to PDF (§ 21.2.9,
 * § 21.2.11; decision О-2). */
export function ReportView({ code, title, before }: { code: string; title: string; before?: ReactNode }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  // A dashboard opens with today (customer's decision of 31.12.2026).
  const [filters, setFilters] = useState<ReportFilters>(() => {
    const today = toLocalInput(new Date(), company.timezone ?? "UTC").slice(0, 10);
    return { ...EMPTY_FILTERS, start: today, end: today };
  });
  const [exportError, setExportError] = useState<ApiError | null>(null);
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();
  const report = useApi<Report>(["report", company.public_id, code, query], `/c/${company.public_id}/reports/${code}?${query}`);
  const data = report.data;

  async function exportXlsx() {
    if (!data) return;
    setExportError(null);
    const labels: Record<string, string> = { [code]: title };
    for (const b of data.blocks) {
      labels[b.code] = metricLabel(t, b.code);
      if (b.unit === "count") for (const row of b.rows) labels[`part_${String(row.part)}`] = t(`reports.part_${String(row.part)}`);
      else for (const key of Object.keys(b.rows[0] ?? {})) labels[`col_${key}`] = t(`reports.col_${key}`);
    }
    const headers = {
      period: t("reports.period"),
      zone: t("reports.zone"),
      location: t("reports.location"),
      whole_company: t("reports.whole_company"),
      no_data: t("reports.no_data"),
    };
    try {
      await downloadFile(`/c/${company.public_id}/reports/${code}/xlsx?${query}`, { labels, headers }, `${code}-${data.filters.start}-${data.filters.end}.xlsx`);
    } catch (caught) {
      setExportError(caught instanceof ApiError ? caught : new ApiError(0, null));
    }
  }

  return (
    <div>
      {/* What is there now stands first; the days and the choices under it belong to the figures
          of the period (customer's decision of 31.12.2026, in place of the one of the same day). */}
      {before}
      <FilterBar code={code} value={filters} onChange={setFilters} />
      {data ? (
        <p className="small muted">
          {t("reports.applied", { start: data.filters.start, end: data.filters.end, zone: zoneShort(data.filters.zone) })}
        </p>
      ) : null}
      {/* At the right end of the line under the tabs (customer's remark of 23.12.2026). */}
      <InSubBar end>
        <div className="section-actions no-print">
          <button type="button" className="secondary" onClick={() => window.print()}>
            {t("reports.print")}
          </button>
          {can("reports.export") ? (
            <button type="button" className="secondary" disabled={!data} onClick={() => void exportXlsx()}>
              {t("reports.xlsx")}
            </button>
          ) : null}
        </div>
      </InSubBar>
      <ErrorMessage error={exportError ?? (report.error instanceof ApiError ? report.error : null)} />
      {report.isLoading ? <Loading /> : null}
      {data && !data.blocks.length ? <p className="muted">{t("reports.nothing_available")}</p> : null}
      <div className="metric-grid">
        {(data?.blocks ?? []).map((b) => {
          const where = areaText(t, b);
          return (
            <Card key={b.code} title={metricLabel(t, b.code)}>
              <BlockValue block={b} />
              {where ? <p className="muted small">{where}</p> : null}
              {b.link ? (
                <Link className="small no-print" to={companyPath(company, b.link)}>
                  {t("reports.open_list")}
                </Link>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/** XLSX of a dashboard that has its own page, as «Warehouse» (§ 21.2.9): the same data and the
 * labels of the interface. The period is the current month, as on the page. */
export function ExportButton({ code, title }: { code: string; title: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  if (!can("reports.export")) return null;

  async function run() {
    setError(null);
    setPending(true);
    try {
      const data = await api<Report>(`/c/${company.public_id}/reports/${code}`);
      const labels: Record<string, string> = { [code]: title };
      for (const b of data.blocks) {
        labels[b.code] = metricLabel(t, b.code);
        for (const key of Object.keys(b.rows[0] ?? {})) labels[`col_${key}`] = t(`reports.col_${key}`, { defaultValue: key });
      }
      const headers = { period: t("reports.period"), zone: t("reports.zone"), whole_company: t("reports.whole_company"), no_data: t("reports.no_data") };
      await downloadFile(`/c/${company.public_id}/reports/${code}/xlsx`, { labels, headers }, `${code}-${data.filters.start}-${data.filters.end}.xlsx`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, null));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="no-print">
      {/* At the right end of the line under the tabs (customer's remark of 23.12.2026). */}
      <InSubBar end>
        <div className="section-actions no-print">
          <button type="button" className="secondary" disabled={pending} onClick={() => void run()}>
            {t("reports.xlsx")}
          </button>
        </div>
      </InSubBar>
      <ErrorMessage error={error} />
    </div>
  );
}
