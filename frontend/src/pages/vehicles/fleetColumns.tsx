import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Vehicle } from "../../api/types";
import { Icon } from "../../components/icons";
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
  onHold,
}: {
  column: keyof FleetFilter;
  label: string;
  filter: FleetFilter;
  onChange: (filter: FleetFilter) => void;
  /** The line is being typed in: its table stays in place even with nothing found. */
  onHold?: (held: boolean) => void;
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
          onFocus={() => onHold?.(true)}
          onBlur={() => {
            onHold?.(false);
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
