import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Vehicle } from "../../api/types";
import { Icon } from "../../components/icons";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { useDismiss } from "../../components/useDismiss";
import type { Tag } from "../tags/Tags";

/** What the list of vehicles is searched by: each column has a search of its own, opened by a
 * press on its heading (customer's decisions of 07.12.2026, instead of the search of the
 * section). */
export type FleetFilter = { name: string; model: string; plate: string };
export const NO_FILTER: FleetFilter = { name: "", model: "", plate: "" };

/** The make and the model of a vehicle, as its column shows them. */
export const modelOf = (vehicle: Vehicle) =>
  [vehicle.characteristics.make_name, vehicle.characteristics.model_name].filter(Boolean).join(" ");

const has = (text: string | null | undefined, part: string) => (text ?? "").toLowerCase().includes(part.trim().toLowerCase());

export const isFiltering = (filter: FleetFilter) => Object.values(filter).some((text) => text.trim());

/** A column is searched by what it shows: the name — by the name, the ID and the tags that
 * stand in its cell; the make and the model; the plate. */
export function fleetMatches(vehicle: Vehicle, filter: FleetFilter, tags: Tag[]) {
  return (
    (!filter.name.trim() ||
      [vehicle.name, vehicle.vehicle_id, ...tags.map((tag) => tag.name)].some((text) => has(text, filter.name))) &&
    (!filter.model.trim() || has(modelOf(vehicle), filter.model)) &&
    (!filter.plate.trim() || has(vehicle.characteristics.plate, filter.plate))
  );
}

/** The heading of a searched column: pressed, it becomes the line the column is searched by.
 * «Escape» clears it; emptied and left, it is the heading again. */
export function SearchHead({
  column,
  label,
  filter,
  onChange,
}: {
  column: keyof FleetFilter;
  label: string;
  filter: FleetFilter;
  onChange: (filter: FleetFilter) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const value = filter[column];
  const name = t("vehicles.search_by", { column: label });
  return (
    <th className={`search-head${column === "name" ? " name-head" : ""}`}>
      {open || value ? (
        <input
          type="search"
          autoFocus={open}
          value={value}
          placeholder={label}
          aria-label={name}
          onChange={(event) => onChange({ ...filter, [column]: event.target.value })}
          onBlur={() => {
            if (!value) setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            onChange({ ...filter, [column]: "" });
            setOpen(false);
          }}
        />
      ) : (
        <button type="button" className="head-search" aria-label={name} title={name} onClick={() => setOpen(true)}>
          {label} <Icon name="search" size={13} />
        </button>
      )}
    </th>
  );
}

/** The headings of the columns, once over all the locations of a list (customer's decision of
 * 07.12.2026: they are not repeated in every location). `columns` — the widths, the same as in
 * the tables under it; `rest` — the headings after the three searched ones. */
export function FleetHead({
  filter,
  onChange,
  columns,
  rest,
}: {
  filter: FleetFilter;
  onChange: (filter: FleetFilter) => void;
  columns: ReactNode;
  rest: string[];
}) {
  const { t } = useTranslation();
  return (
    <div className="fleet-head">
      <table className="fleet-table">
        {columns}
        <thead>
          <tr>
            {(["name", "model", "plate"] as const).map((column) => (
              <SearchHead
                key={column}
                column={column}
                label={t(column === "name" ? "vehicles.name" : `vehicles.${column}_column`)}
                filter={filter}
                onChange={onChange}
              />
            ))}
            {rest.map((text) => (
              <th key={text}>{text}</th>
            ))}
          </tr>
        </thead>
      </table>
    </div>
  );
}

/** The cells of the make with the model and of the plate, the same in every list of vehicles. */
export function FleetCells({ vehicle }: { vehicle: Vehicle }) {
  const { t } = useTranslation();
  return (
    <>
      <td data-label={t("vehicles.model_column")}>
        <span>{modelOf(vehicle) || "—"}</span>
      </td>
      <td data-label={t("vehicles.plate_column")}>
        <span>{vehicle.characteristics.plate || "—"}</span>
      </td>
    </>
  );
}

/** Restricted for the rental: not admitted to it, or under a manual restriction forbidding the
 * issue. */
export const rentalLimited = (vehicle: Vehicle) =>
  !vehicle.rental_readiness.ready || (vehicle.restriction?.state === "active" && vehicle.restriction.forbid_rental_issue);

/** The occupancy of a vehicle as a button: pressed, it opens what may be done with the vehicle.
 * With nothing to do it is a plain mark. */
export function StateMenu({ label, tone, items }: { label: string; tone: "ok" | "warn"; items: { to: string; text: string }[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  if (!items.length) return <span className={`badge ${tone}`}>{label}</span>;
  return (
    <span className="row-menu state-menu" ref={root}>
      <button
        type="button"
        className={`badge ${tone} badge-button`}
        // Named apart from the filter of the same word over the list.
        aria-label={t("rentals.park_state_actions", { state: label })}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {label}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <span className="popup state-pop" role="menu">
          {items.map((item) => (
            <Link key={item.to} role="menuitem" className="menu-row" to={item.to}>
              {item.text}
            </Link>
          ))}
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
  plate: string;
  models: string[];
  locations: string[];
  sort: { by: FleetColumn; down: boolean } | null;
};
export const NO_LOOK: FleetLook = { name: "", plate: "", models: [], locations: [], sort: null };

export const isNarrowed = (look: FleetLook) =>
  Boolean(look.name.trim() || look.plate.trim() || look.models.length || look.locations.length);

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
  const sort = look.sort;
  return vehicles
    .filter(
      (vehicle) =>
        (!look.name.trim() ||
          [vehicle.name, vehicle.vehicle_id, ...tagsOf(vehicle.id).map((tag) => tag.name)].some((text) => has(text, look.name))) &&
        (!look.plate.trim() || has(vehicle.characteristics.plate, look.plate)) &&
        (!look.models.length || look.models.includes(modelOf(vehicle))) &&
        (!look.locations.length || look.locations.includes(placeOf(vehicle))),
    )
    .sort((a, b) =>
      sort
        ? value(a, sort.by).localeCompare(value(b, sort.by), undefined, { numeric: true, sensitivity: "base" }) * (sort.down ? -1 : 1)
        : rank(a) - rank(b),
    );
}

/** The heading of a column: pressed, it opens what the column is narrowed by — a dot marks a
 * choice made. Beside it stand the two arrows that order the list by the column: pressed once
 * — one way, pressed again — the other way (customer's decision of 07.12.2026). */
function HeadMenu({
  label,
  sorted,
  narrowed,
  onSort,
  className = "",
  children,
}: {
  label: string;
  sorted: "up" | "down" | null;
  narrowed: boolean;
  onSort: (down: boolean) => void;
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
    <th className={`search-head menu-head ${className}`} aria-sort={sorted === "up" ? "ascending" : sorted === "down" ? "descending" : undefined}>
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
        <button
          type="button"
          className={`head-sort${sorted ? ` active ${sorted}` : ""}`}
          aria-label={order}
          title={order}
          onClick={() => onSort(sorted === "up")}
        >
          <MotionIcon name="swap" size={14} />
        </button>
        {open ? (
          <div className="popup head-pop" role="group" aria-label={label}>
            {children}
          </div>
        ) : null}
      </span>
    </th>
  );
}

function Ticks({ values, chosen, onChange }: { values: string[]; chosen: string[]; onChange: (chosen: string[]) => void }) {
  const { t } = useTranslation();
  return (
    <>
      {values.map((value) => (
        <label key={value} className="menu-check">
          <input
            type="checkbox"
            checked={chosen.includes(value)}
            onChange={(event) => onChange(event.target.checked ? [...chosen, value] : chosen.filter((one) => one !== value))}
          />
          <span>{value || "—"}</span>
        </label>
      ))}
      {chosen.length ? (
        <button type="button" className="menu-row" onClick={() => onChange([])}>
          {t("vehicles.filter_reset")}
        </button>
      ) : null}
    </>
  );
}

/** The headings of the one list: `locations` — the names to choose from, none for the client
 * vehicles (they have no location); `rest` — the headings that are not pressed. */
export function FleetHeads({
  look,
  onChange,
  models,
  locations,
  rest,
}: {
  look: FleetLook;
  onChange: (look: FleetLook) => void;
  models: string[];
  locations: string[] | null;
  rest: string[];
}) {
  const { t } = useTranslation();
  const sorted = (by: FleetColumn) => (look.sort?.by === by ? (look.sort.down ? "down" : "up") : null);
  const onSort = (by: FleetColumn) => (down: boolean) => onChange({ ...look, sort: { by, down } });
  const line = (column: "name" | "plate", label: string) => (
    <input
      type="search"
      autoFocus
      value={look[column]}
      placeholder={label}
      aria-label={t("vehicles.search_by", { column: label })}
      onChange={(event) => onChange({ ...look, [column]: event.target.value })}
    />
  );
  const [name, model, place, plate] = [t("vehicles.name"), t("vehicles.model_column"), t("vehicles.location"), t("vehicles.plate_column")];
  return (
    <thead>
      <tr>
        <HeadMenu label={name} className="name-head" sorted={sorted("name")} narrowed={Boolean(look.name.trim())} onSort={onSort("name")}>
          {line("name", name)}
        </HeadMenu>
        <HeadMenu label={model} sorted={sorted("model")} narrowed={look.models.length > 0} onSort={onSort("model")}>
          <Ticks values={models} chosen={look.models} onChange={(models) => onChange({ ...look, models })} />
        </HeadMenu>
        {locations ? (
          <HeadMenu label={place} sorted={sorted("location")} narrowed={look.locations.length > 0} onSort={onSort("location")}>
            <Ticks values={locations} chosen={look.locations} onChange={(locations) => onChange({ ...look, locations })} />
          </HeadMenu>
        ) : null}
        <HeadMenu label={plate} sorted={sorted("plate")} narrowed={Boolean(look.plate.trim())} onSort={onSort("plate")}>
          {line("plate", plate)}
        </HeadMenu>
        {rest.map((text) => (
          <th key={text}>{text}</th>
        ))}
      </tr>
    </thead>
  );
}
