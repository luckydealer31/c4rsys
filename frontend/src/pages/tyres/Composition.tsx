import { useTranslation } from "react-i18next";

import type { TyreCatalog, TyreVisit, TyreWork } from "../../api/types";
import { usePrices } from "./hooks";
import { linesOf, priceOf, tableCurrency, takenLines, withWheels, type Chosen, type Line } from "./price";
import { amountText } from "./words";

const WHEELS = 4;

/** The works that may be chosen: the active ones and those the visit already has. */
export function worksFor(catalog: TyreCatalog, visit?: TyreVisit): TyreWork[] {
  const had = new Set(visit?.jobs.map((job) => job.work_id));
  return catalog.works.filter((work) => work.state === "active" || had.has(work.id));
}

/** What the visit has already agreed on: a line that is not touched keeps its price, as the server
 * keeps it. */
function agreedPrice(visit: TyreVisit | undefined, chosen: Chosen, line: Line, quantity: number): string | null | undefined {
  if (!visit || visit.vehicle_type_id !== chosen.vehicleType) return undefined;
  const marks = (ids: string[]) => [...ids].sort().join();
  if (line.work.surcharged && marks(visit.surcharges.map((s) => s.id)) !== marks(chosen.surcharges)) return undefined;
  const job = visit.jobs.find((j) => j.work_id === line.work.id && j.radius === line.radius && j.quantity === quantity);
  return job?.price ?? undefined;
}

export function linePrices(catalog: TyreCatalog, locationId: string, chosen: Chosen, visit?: TyreVisit): (string | null)[] {
  return takenLines(worksFor(catalog, visit), chosen).map(
    ({ line, quantity }) => agreedPrice(visit, chosen, line, quantity) ?? priceOf(catalog, locationId, chosen, line, quantity),
  );
}

/** The wheels, the special tyres and the works of a visit; the price is seen at once (customer's
 * decision of 26.12.2026: the type of the vehicle, the radius, the special tyres, a ready complex
 * or works by the wheel). */
export function CompositionFields({
  catalog,
  locationId,
  value,
  onChange,
  visit,
}: {
  catalog: TyreCatalog;
  locationId: string;
  value: Chosen;
  onChange: (value: Chosen) => void;
  visit?: TyreVisit;
}) {
  const { t } = useTranslation();
  const seen = usePrices();
  const works = worksFor(catalog, visit);
  const types = catalog.vehicle_types.filter((x) => x.state === "active" || x.id === value.vehicleType);
  const kept = new Set(visit?.surcharges.map((s) => s.id));
  const marks = catalog.surcharges.filter((x) => x.state === "active" || kept.has(x.id));
  const radii = [...new Set([...catalog.radii, ...[value.radius, value.rear].filter((r): r is string => r !== null)])].sort(
    (a, b) => Number(a) - Number(b),
  );
  const usual = catalog.vehicle_types.find((x) => x.id === value.vehicleType)?.wheels ?? WHEELS;
  const put = (key: string, quantity: number) => onChange({ ...value, lines: { ...value.lines, [key]: Math.max(0, Math.min(100, quantity)) } });
  const wheels = (change: Partial<Pick<Chosen, "radius" | "rear">>) => onChange(withWheels(works, value, change));

  function turn(work: TyreWork, on: boolean) {
    const lines = { ...value.lines };
    const own = linesOf(work, value);
    // Of the wheels of two radii — so many on each axle.
    own.forEach((line, i) => {
      const half = i === 0 ? Math.ceil(usual / 2) : Math.floor(usual / 2);
      lines[line.key] = !on ? 0 : work.kind === "complex" ? 1 : own.length === 1 ? usual : half;
    });
    onChange({ ...value, lines });
  }

  // A price is shown in the currency it was set in, not in the main one of the day.
  const currencyOf = (line: Line) =>
    tableCurrency(catalog.prices, locationId, line.work, value.vehicleType, line.radius) ?? catalog.currency ?? "";
  // Prices in different currencies are not added up: a total for each currency.
  const totals = () => {
    const taken = takenLines(worksFor(catalog, visit), value);
    const codes = [...new Set(taken.map(({ line }) => currencyOf(line)))];
    if (codes.length < 2) return amountText(prices, codes[0] ?? catalog.currency, catalog.minor_units, t);
    return codes
      .map((code) =>
        amountText(
          prices.filter((_, i) => { const at = taken[i]; return at !== undefined && currencyOf(at.line) === code; }),
          code,
          catalog.minor_units,
          t,
        ),
      )
      .join(" + ");
  };
  const priceText = (line: Line, quantity: number) => {
    const price = agreedPrice(visit, value, line, quantity) ?? priceOf(catalog, locationId, value, line, quantity);
    return price === null ? t("tyres.no_price") : `${price} ${currencyOf(line)}`;
  };
  const row = (work: TyreWork) => {
    const own = linesOf(work, value);
    const on = own.some((line) => (value.lines[line.key] ?? 0) > 0);
    return (
      <li key={work.id} className="tyre-work">
        <label>
          <input type="checkbox" checked={on} onChange={(e) => turn(work, e.target.checked)} /> {work.name}
        </label>
        <div className="tyre-work-lines">
          {own.map((line) => {
            const quantity = value.lines[line.key] ?? 0;
            const name = own.length > 1 ? `${work.name} R${line.radius}` : work.name;
            return (
              <span key={line.key} className="tyre-work-line">
                {own.length > 1 ? <span className="muted small">R{line.radius}</span> : null}
                {on && work.kind === "wheel" ? (
                  <span className="tyre-count" role="group" aria-label={t("tyres.wheels_of", { work: name })}>
                    <button type="button" className="secondary small" aria-label={t("tyres.fewer", { work: name })} disabled={quantity === 0} onClick={() => put(line.key, quantity - 1)}>
                      −
                    </button>
                    <output>{quantity}</output>
                    <button type="button" className="secondary small" aria-label={t("tyres.more", { work: name })} onClick={() => put(line.key, quantity + 1)}>
                      +
                    </button>
                  </span>
                ) : null}
                {seen ? (
                  <span className={`tyre-line-price${on ? "" : " muted"}`}>
                    {/* Not chosen yet — the price of one wheel, or of the whole complex. */}
                    {on ? (quantity ? priceText(line, quantity) : "") : priceText(line, 1)}
                  </span>
                ) : null}
              </span>
            );
          })}
        </div>
      </li>
    );
  };
  const complexes = works.filter((work) => work.kind === "complex");
  const byWheel = works.filter((work) => work.kind === "wheel");
  const prices = linePrices(catalog, locationId, value, visit);

  return (
    <div className="stack tyre-composition">
      <Choice label={t("tyres.vehicle_type")} empty={t("tyres.no_types")}>
        {types.map((x) => (
          <button key={x.id} type="button" className="toggle-chip plain" aria-pressed={value.vehicleType === x.id} onClick={() => onChange({ ...value, vehicleType: value.vehicleType === x.id ? null : x.id })}>
            {x.name}
          </button>
        ))}
      </Choice>
      <Choice label={value.rear === null ? t("tyres.radius") : t("tyres.radius_front")}>
        {radii.map((r) => (
          <button key={r} type="button" className="toggle-chip plain" aria-pressed={value.radius === r} onClick={() => wheels({ radius: value.radius === r ? null : r, ...(value.radius === r ? { rear: null } : {}) })}>
            R{r}
          </button>
        ))}
      </Choice>
      {value.radius !== null ? (
        <label className="small">
          <input type="checkbox" checked={value.rear !== null} onChange={(e) => wheels({ rear: e.target.checked ? value.radius : null })} /> {t("tyres.rear_differs")}
        </label>
      ) : null}
      {value.rear !== null ? (
        <Choice label={t("tyres.radius_rear")}>
          {radii.map((r) => (
            <button key={r} type="button" className="toggle-chip plain" aria-pressed={value.rear === r} onClick={() => wheels({ rear: r })}>
              R{r}
            </button>
          ))}
        </Choice>
      ) : null}
      {marks.length ? (
        <Choice label={t("tyres.special")}>
          {marks.map((x) => {
            const on = value.surcharges.includes(x.id);
            return (
              <button key={x.id} type="button" className="toggle-chip" aria-pressed={on} onClick={() => onChange({ ...value, surcharges: on ? value.surcharges.filter((id) => id !== x.id) : [...value.surcharges, x.id] })}>
                {x.name}
                {seen ? ` +${x.percent} %` : ""}
              </button>
            );
          })}
        </Choice>
      ) : null}
      {works.length === 0 ? <p className="muted">{t("tyres.no_works")}</p> : null}
      {complexes.length ? (
        <fieldset className="tyre-works">
          <legend>{t("tyres.complexes")}</legend>
          <ul>{complexes.map(row)}</ul>
        </fieldset>
      ) : null}
      {byWheel.length ? (
        <fieldset className="tyre-works">
          <legend>{t("tyres.by_wheel")}</legend>
          <ul>{byWheel.map(row)}</ul>
        </fieldset>
      ) : null}
      {seen && prices.length ? (
        <p className="tyre-total" role="status">
          <span className="muted">{t("tyres.total")}</span> <strong>{totals()}</strong>
        </p>
      ) : null}
    </div>
  );
}

function Choice({ label, empty, children }: { label: string; empty?: string; children: React.ReactNode[] }) {
  return (
    <div role="group" aria-label={label}>
      <div className="tyre-choice-name">{label}</div>
      {children.length ? <div className="chips">{children}</div> : <p className="muted small">{empty}</p>}
    </div>
  );
}
