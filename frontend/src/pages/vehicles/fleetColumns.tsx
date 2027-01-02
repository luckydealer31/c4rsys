import { SortArrow } from "../../components/ui";
import type { TFunction } from "i18next";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Vehicle } from "../../api/types";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { useDismiss } from "../../components/useDismiss";
import type { Tag } from "../tags/Tags";

/** The owner in a list of vehicles. An owner kept as a card — an investor or a client — is a link
 * that opens the card, for who may see it (customer's remark of 02.01.2027). */
export function OwnerCell({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  const can = useCan();
  const company = useCompany();
  const owner = vehicle.owner;
  const path =
    owner?.counterparty && can("investor.view")
      ? `/clients/investors/${owner.counterparty.id}`
      : owner?.client && (can("client.list") || can("client.find"))
        ? `/clients/${owner.client.id}`
        : null;
  return (
    <td data-label={t("ownership.owner")}>
      {path && owner?.name ? <Link to={companyPath(company, path)}>{owner.name}</Link> : owner?.name || null}
    </td>
  );
}

/** The make and the model of a vehicle, as its column shows them. */
export const modelOf = (vehicle: Vehicle) =>
  [vehicle.characteristics.make_name, vehicle.characteristics.model_name].filter(Boolean).join(" ");

/** The characteristics that are columns of the list (customer's remark of 31.12.2026): the colour,
 * the fuel, the year, the drive and the gearbox are narrowed by ticks, as the make with the
 * model; the VIN is a column only. Not shown until their user puts them on. */
export const SPECS = ["color", "fuel", "year", "drive", "gearbox"] as const;
export type Spec = (typeof SPECS)[number];
const SPEC_LABEL: Record<Spec, string> = {
  color: "vehicles.color",
  fuel: "vehicles.fuel_type",
  year: "vehicles.year",
  drive: "vehicles.drive",
  gearbox: "vehicles.transmission",
};
/** What a vehicle has in such a column: the code where the value is one of a list. */
export const specOf = (vehicle: Vehicle, spec: Spec) => {
  const c = vehicle.characteristics;
  return spec === "color"
    ? (c.color ?? "").trim()
    : spec === "fuel"
      ? (c.fuel_type ?? "")
      : spec === "year"
        ? c.year === null || c.year === undefined ? "" : String(c.year)
        : spec === "drive"
          ? (c.drive ?? "")
          : (c.transmission ?? "");
};
/** The words of such a value: a code is translated, what was typed stays as typed. */
export const specWords = (t: TFunction, spec: Spec, value: string) =>
  !value || spec === "color" || spec === "year"
    ? value
    : t(`vehicles.${spec === "drive" ? "drives" : spec}.${value}`, { defaultValue: value });
/** The values of the list, to tick from. */
export const specsOf = (vehicles: Vehicle[]) =>
  Object.fromEntries(
    SPECS.map((spec) => [
      spec,
      [...new Set(vehicles.map((vehicle) => specOf(vehicle, spec)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    ]),
  ) as Record<Spec, string[]>;

/** The widths of these columns and of the VIN in the list, after the owner's. */
export function SpecCols() {
  return (
    <>
      {SPECS.map((spec) => (
        <col key={spec} className="col-spec" />
      ))}
      <col className="col-spec col-vin" />
    </>
  );
}

/** The cells of these columns and of the VIN, after the owner. */
export function SpecCells({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  return (
    <>
      {SPECS.map((spec) => (
        <td key={spec} data-label={t(SPEC_LABEL[spec])}>
          {specWords(t, spec, specOf(vehicle, spec)) || null}
        </td>
      ))}
      <td data-label={t("vehicles.vin")}>{vehicle.characteristics.vin || null}</td>
    </>
  );
}

const has = (text: string | null | undefined, part: string) => (text ?? "").toLowerCase().includes(part.trim().toLowerCase());

/** Restricted for the rental: not admitted to it, or under a manual restriction forbidding the
 * issue. */
export const rentalLimited = (vehicle: Vehicle) =>
  !vehicle.rental_readiness.ready || (vehicle.restriction?.state === "active" && vehicle.restriction.forbid_rental_issue);

/** The state of a vehicle in the park of the rental (customer's decision of 07.12.2026): a
 * round dot at the start of the row instead of a column of words — green is free, red is in a
 * rental, orange is in the service, grey is under a restriction. Its words are under the
 * pointer; pressed, it opens what is done with the vehicle. With nothing to do it is a plain dot. */
export type StateItem = { text: string } & ({ to: string } | { onClick: () => void });
export type StateTone = "free" | "rented" | "service" | "limited" | "booked";

export function StateDot({ label, tone, items }: { label: string; tone: StateTone; items: StateItem[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  if (!items.length) return <span className={`state-dot ${tone}`} role="img" aria-label={label} data-tip={label} />;
  return (
    <span className="row-menu state-menu" ref={root}>
      <button
        type="button"
        className={`state-dot ${tone}`}
        // Named apart from the filter of the same word over the list.
        aria-label={t("rentals.park_state_actions", { state: label })}
        // Shown at once, not after the wait of a title (customer's remark of 08.12.2026).
        data-tip={open ? undefined : label}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open ? (
        <span className="popup state-pop" role="menu">
          {items.map((item) =>
            "to" in item ? (
              <Link key={item.text} role="menuitem" className="menu-row" to={item.to}>
                {item.text}
              </Link>
            ) : (
              // What is done in a window over the list, without leaving it.
              <button
                key={item.text}
                type="button"
                role="menuitem"
                className="menu-row"
                onClick={() => {
                  close();
                  item.onClick();
                }}
              >
                {item.text}
              </button>
            ),
          )}
        </span>
      ) : null}
    </span>
  );
}

/** One list of the garage (customer's decisions of 07.12.2026): the vehicles are not divided by
 * their locations — the location is a column; a heading, pressed, opens the order and the
 * choice of its column. The name and the plate are searched by a line; the make with the model
 * and the location — chosen by ticks, one or several. */
export type FleetColumn = "name" | "model" | "location" | "plate";
export type FleetLook = {
  name: string;
  /** What is typed over the plates: it narrows the plates offered and, while none is ticked,
   * the list itself. */
  plate: string;
  /** The plates ticked: one or several (customer's decision of 08.12.2026). */
  plates: string[];
  models: string[];
  locations: string[];
  /** The types of the body ticked over the pictures (customer's decision of 11.12.2026). */
  bodies: string[];
  /** The characteristics ticked, by their column (customer's remark of 31.12.2026). */
  specs: Partial<Record<Spec, string[]>>;
  sort: { by: FleetColumn; down: boolean } | null;
};
export const NO_LOOK: FleetLook = { name: "", plate: "", plates: [], models: [], locations: [], bodies: [], specs: {}, sort: null };

export const isNarrowed = (look: FleetLook) =>
  Boolean(
    look.name.trim() || look.plate.trim() || look.plates.length || look.models.length || look.locations.length || look.bodies.length ||
      SPECS.some((spec) => look.specs[spec]?.length),
  );

/** The vehicles the list shows, in its order. Not ordered by a column, they stand by their
 * locations, in the order of the locations. */
export function fleetRows(
  vehicles: Vehicle[],
  look: FleetLook,
  tagsOf: (id: string) => Tag[],
  placeOf: (vehicle: Vehicle) => string,
  places: string[],
) {
  const value = (vehicle: Vehicle, by: FleetColumn) =>
    by === "name" ? vehicle.name : by === "model" ? modelOf(vehicle) : by === "plate" ? (vehicle.characteristics.plate ?? "") : placeOf(vehicle);
  const rank = (vehicle: Vehicle) => {
    const at = places.indexOf(placeOf(vehicle));
    return at < 0 ? places.length : at;
  };
  // Only the name orders the list; an order kept from before by another column is not followed.
  const sort = look.sort?.by === "name" ? look.sort : null;
  return vehicles
    .filter(
      (vehicle) =>
        (!look.name.trim() ||
          [vehicle.name, vehicle.vehicle_id, ...tagsOf(vehicle.id).map((tag) => tag.name)].some((text) => has(text, look.name))) &&
        // The choices of the columns do not replace one another: a vehicle is shown when it
        // fits every one of them — a ticked plate that is not at the chosen location is not.
        (look.plates.length
          ? look.plates.includes(vehicle.characteristics.plate ?? "")
          : !look.plate.trim() || has(vehicle.characteristics.plate, look.plate)) &&
        (!look.models.length || look.models.includes(modelOf(vehicle))) &&
        (!look.bodies.length || look.bodies.includes(vehicle.characteristics.body_type ?? "")) &&
        SPECS.every((spec) => !look.specs[spec]?.length || look.specs[spec].includes(specOf(vehicle, spec))) &&
        (!look.locations.length || look.locations.includes(placeOf(vehicle))),
    )
    .sort((a, b) =>
      sort
        ? value(a, sort.by).localeCompare(value(b, sort.by), undefined, { numeric: true, sensitivity: "base" }) * (sort.down ? -1 : 1)
        : rank(a) - rank(b),
    );
}

/** The heading of a column: pressed, it opens what the column is narrowed by — a dot marks a
 * choice made. After the name (customer's remark of 19.12.2026, as the arrow of a number) stands
 * the arrow that orders the list by it: pressed once —
 * one way, pressed again — the other way; the other columns are not ordered by (customer's
 * decisions of 07–08.12.2026). */
export function HeadMenu({
  label,
  sorted,
  narrowed,
  onSort,
  className = "",
  col,
  lock = false,
  off = false,
  width,
  children,
}: {
  /** Not shown until its user puts it on among the columns. */
  off?: boolean;
  /** The width the column begins with, where the list sets one. */
  width?: string;
  /** The name of the column for the columns its user chooses (`useColumns`); `lock` — it is
   * never hidden, yet it is moved as any other (customer's remark of 12.12.2026). */
  col?: string;
  lock?: boolean;
  label: string;
  sorted: "up" | "down" | null;
  narrowed: boolean;
  onSort?: (down: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const order = t("vehicles.sort_by", { column: label });
  return (
    <th
      className={`search-head menu-head ${className}`}
      style={width ? { width } : undefined}
      data-col={col}
      data-label={col ? label : undefined}
      data-lock={col && lock ? "" : undefined}
      data-off={col && off ? "" : undefined}
      aria-sort={sorted === "up" ? "ascending" : sorted === "down" ? "descending" : undefined}
    >
      <span className="row-menu" ref={root}>
        <button
          type="button"
          className={`head-search${narrowed ? " active" : ""}`}
          aria-haspopup="true"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {label}
          {narrowed ? <span className="head-dot" aria-hidden="true" /> : null}
        </button>
        {onSort ? (
          <button
            type="button"
            className={`head-sort${sorted ? ` active ${sorted}` : ""}`}
            aria-label={order}
            title={order}
            onClick={() => onSort(sorted === "up")}
          >
            <SortArrow down={sorted === "down"} idle={!sorted} />
          </button>
        ) : null}
        {open ? (
          <div className="popup head-pop" role="group" aria-label={label}>
            {children}
          </div>
        ) : null}
      </span>
    </th>
  );
}

/** «Show all» stands first in every choice of a column (customer's decision of 08.12.2026):
 * marked while the column is not narrowed, pressed — it takes the choice off. */
function ShowAll({ all, onClick }: { all: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="menu-row show-all" aria-pressed={all} onClick={onClick}>
      {/* The mark is a drawing: the name of the button is its words alone. */}
      <span className="mark" aria-hidden="true">
        ✓
      </span>
      {t("vehicles.filter_reset")}
    </button>
  );
}

/** The heading over the pictures: pressed, it opens the types of the body to tick. */
function HeadPick({ label, narrowed, children }: { label: string; narrowed: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  return (
    <span className="row-menu head-body" ref={root}>
      <button
        type="button"
        className={`head-search${narrowed ? " active" : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
        {narrowed ? <span className="head-dot" aria-hidden="true" /> : null}
      </button>
      {open ? (
        <div className="popup head-pop" role="group" aria-label={label}>
          {children}
        </div>
      ) : null}
    </span>
  );
}

export function Ticks({
  values,
  chosen,
  onChange,
  labelOf,
}: {
  values: string[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
  /** The words of a value, where the value is a code. */
  labelOf?: (value: string) => string;
}) {
  return (
    <>
      <ShowAll all={!chosen.length} onClick={() => onChange([])} />
      {values.map((value) => (
        <label key={value} className="menu-check">
          <input
            type="checkbox"
            checked={chosen.includes(value)}
            onChange={(event) => onChange(event.target.checked ? [...chosen, value] : chosen.filter((one) => one !== value))}
          />
          <span>{(labelOf ? labelOf(value) : value) || "—"}</span>
        </label>
      ))}
    </>
  );
}

/** The headings of the one list: `locations` — the names to choose from, none for the client
 * vehicles (they have no location); the columns stand as the customer named
 * them on 07.12.2026 — the name, the make with the model, the plate, the odometer, the location,
 * and then `rest`, the headings that are not pressed.
 *
 * The dot of the state, the picture of the body and the name are three columns (customer's
 * remark of 12.12.2026). The dot (`dot` — the list has one) carries no word over it, stands
 * first at the left edge and is neither hidden, nor moved, nor made wider. The picture is put
 * off and moved as any column, its width is set. The name is never hidden, yet it is moved. */
export function FleetHeads({
  look,
  onChange,
  dot = false,
  models,
  plates,
  bodies,
  locations,
  odometer,
  tags,
  specs,
  rest,
}: {
  /** The values of the characteristics of the list, to tick from. */
  specs: Record<Spec, string[]>;
  /** The rows begin with the dot of the state. */
  dot?: boolean;
  look: FleetLook;
  onChange: (look: FleetLook) => void;
  models: string[];
  /** The plates of the list, to tick from. */
  plates: string[];
  /** The types of the body of the list, to tick from. */
  bodies: string[];
  locations: string[] | null;
  odometer: string;
  /** The heading of the column of the tags, after the odometer — where the list has one. */
  tags?: ReactNode;
  rest: string[];
}) {
  const { t } = useTranslation();
  const sorted = (by: FleetColumn) => (look.sort?.by === by ? (look.sort.down ? "down" : "up") : null);
  const onSort = (by: FleetColumn) => (down: boolean) => onChange({ ...look, sort: { by, down } });
  const line = (column: "name", label: string) => (
    <>
      <input
        type="search"
        autoFocus
        value={look[column]}
        placeholder={label}
        aria-label={t("vehicles.search_by", { column: label })}
        onChange={(event) => onChange({ ...look, [column]: event.target.value })}
      />
      <ShowAll all={!look[column].trim()} onClick={() => onChange({ ...look, [column]: "" })} />
    </>
  );
  const [name, model, place, plate] = [t("vehicles.name"), t("vehicles.model_column"), t("vehicles.location"), t("vehicles.plate_column")];
  const body = t("vehicles.body_column");
  return (
    <thead>
      <tr>
        {/* No word over the dots: the name of the column is read out, not shown. */}
        {dot ? <th className="dot-head" data-col="state" data-lock="" data-fixed="" data-rigid="18" aria-label={t("vehicles.status_column")} /> : null}
        <th className="search-head menu-head body-head" data-col="body" data-label={body} data-rigid="80">
          <HeadPick label={body} narrowed={look.bodies.length > 0}>
            <Ticks
              values={bodies}
              chosen={look.bodies}
              onChange={(bodies) => onChange({ ...look, bodies })}
              labelOf={(code) => (code ? t(`vehicles.body.${code}`) : "")}
            />
          </HeadPick>
        </th>
        <HeadMenu
          label={name}
          className="name-head"
          col="name"
          lock
          sorted={sorted("name")}
          narrowed={Boolean(look.name.trim())}
          onSort={onSort("name")}
        >
          {line("name", name)}
        </HeadMenu>
        <HeadMenu label={model} col="model" sorted={null} narrowed={look.models.length > 0}>
          <Ticks values={models} chosen={look.models} onChange={(models) => onChange({ ...look, models })} />
        </HeadMenu>
        <HeadMenu label={plate} col="plate" sorted={null} narrowed={Boolean(look.plate.trim() || look.plates.length)}>
          {/* The plates of the list, to tick one or several; the line narrows what is offered
              (customer's decision of 08.12.2026). The ticked ones stay offered. */}
          <input
            type="search"
            autoFocus
            value={look.plate}
            placeholder={plate}
            aria-label={t("vehicles.search_by", { column: plate })}
            onChange={(event) => onChange({ ...look, plate: event.target.value })}
          />
          <ShowAll all={!look.plate.trim() && !look.plates.length} onClick={() => onChange({ ...look, plate: "", plates: [] })} />
          {plates
            .filter((one) => one && (look.plates.includes(one) || !look.plate.trim() || has(one, look.plate)))
            .map((one) => (
              <label key={one} className="menu-check">
                <input
                  type="checkbox"
                  checked={look.plates.includes(one)}
                  onChange={(event) =>
                    onChange({ ...look, plates: event.target.checked ? [...look.plates, one] : look.plates.filter((other) => other !== one) })
                  }
                />
                <span>{one}</span>
              </label>
            ))}
        </HeadMenu>
        <th data-col="odometer">{odometer}</th>
        {tags === undefined ? null : <th data-col="tags">{tags}</th>}
        {/* What the list has for whoever wants it (customer's remark of 12.12.2026): not shown
            until its user puts it on among the columns. */}
        <th data-col="owner" data-off="">
          {t("ownership.owner")}
        </th>
        {SPECS.map((spec) => (
          <HeadMenu key={spec} label={t(SPEC_LABEL[spec])} col={spec} off sorted={null} narrowed={Boolean(look.specs[spec]?.length)}>
            <Ticks
              values={specs[spec]}
              chosen={look.specs[spec] ?? []}
              onChange={(chosen) => onChange({ ...look, specs: { ...look.specs, [spec]: chosen } })}
              labelOf={(value) => specWords(t, spec, value)}
            />
          </HeadMenu>
        ))}
        <th data-col="vin" data-off="">
          {t("vehicles.vin")}
        </th>
        {locations ? (
          <HeadMenu label={place} col="location" className="last-place" sorted={null} narrowed={look.locations.length > 0}>
            <Ticks values={locations} chosen={look.locations} onChange={(locations) => onChange({ ...look, locations })} />
          </HeadMenu>
        ) : null}
        {rest.map((text, index) => (
          <th key={text} data-col={`rest${index}`}>
            {text}
          </th>
        ))}
      </tr>
    </thead>
  );
}
