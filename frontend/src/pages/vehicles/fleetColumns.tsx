import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Vehicle } from "../../api/types";
import { Icon } from "../../components/icons";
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
