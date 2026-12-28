import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import type { ImportMapping, ImportTable } from "../../api/types";
import { Card, ErrorMessage, Field } from "../../components/ui";

/** Where the names of the values are kept already; the others are records of the company. */
const NAMES: Record<string, string> = {
  relation: "vehicles.relation_",
  odometer_unit: "vehicles.unit_",
  vehicle_type: "vehicles.type_",
  body_type: "vehicles.body.",
  fuel_type: "vehicles.fuel.",
  transmission: "vehicles.gearbox.",
  drive: "vehicles.drives.",
  owner_kind: "vehicles.owner_kind_",
  kind: "clients.kind_",
  phone_messenger: "clients.messenger_",
  phone_2_messenger: "clients.messenger_",
  unit: "warehouse.unit_",
};
const DATES = ["birth_date", "production_date", "expiry_date"];

/** A value as the server compares it (`import_words.value`). */
const plain = (value: string) => value.toLowerCase().replaceAll("ё", "е").split(/\s+/).filter(Boolean).join(" ");

/** The columns of a table of another system (ТЗ § 25.9.4): what each means is offered by the system
 * and decided here; the values it did not understand are matched here too. */
export function ImportColumns({
  table,
  fileName,
  pending,
  error,
  onRead,
  onCheck,
  onCancel,
}: {
  table: ImportTable;
  fileName: string;
  pending: boolean;
  error: ApiError | null;
  onRead: (sheet: string, headerRow: string) => void;
  onCheck: (mapping: ImportMapping) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [mapping, setMapping] = useState(table.mapping);
  const [headerRow, setHeaderRow] = useState(String(table.header_row));
  const label = (code: string) => t(`import_fields.${code}`);
  const countries = new Intl.DisplayNames([i18n.language], { type: "region" });
  const choiceName = (field: string, code: string) => {
    const named = table.choices[field]?.names[code];
    if (named) return named;
    if (field === "plate_country") return countries.of(code) ?? code;
    if (NAMES[field]) return t(`${NAMES[field]}${code}`);
    return code === "both" ? t("imports.value_both") : t(`warehouse.value_${code}`);
  };
  const options = (field: string) =>
    (table.choices[field]?.codes ?? []).map((code) => (
      <option key={code} value={code}>
        {choiceName(field, code)}
      </option>
    ));

  const used = new Set(Object.values(mapping.columns).filter(Boolean));
  // A field is given by its column, by another one that fills it, or by one value for all rows.
  const given = (field: string) =>
    used.has(field) || Boolean(mapping.defaults[field]) || (field === "item_id" && used.has("item_name"));
  const missing = table.required.filter((field) => !given(field));
  const unclearDates = table.columns.some(
    (c) => DATES.includes(mapping.columns[c.key] ?? "") && c.dates === "unclear",
  );
  const unknown = (field: string, values: string[]) => {
    const known = table.choices[field]?.known;
    return known ? [...new Set(values.map(plain))].filter((v) => !(v in known)) : [];
  };

  function setColumn(key: string, target: string) {
    setMapping((old) => ({ ...old, columns: { ...old.columns, [key]: target } }));
  }
  function setValue(field: string, value: string, code: string) {
    setMapping((old) => {
      const pairs = Object.fromEntries(Object.entries(old.values[field] ?? {}).filter(([v]) => v !== value));
      if (code !== "?") pairs[value] = code;
      return { ...old, values: { ...old.values, [field]: pairs } };
    });
  }

  return (
    <Card title={`${t("imports.columns_title")}: ${fileName}`}>
      <p>{t("imports.columns_hint", { count: table.rows_count })}</p>
      {table.saved ? (
        <div className="alert ok" role="status">
          {t("imports.columns_saved")}
        </div>
      ) : null}
      {table.refusal ? (
        <div className="alert warn" role="status">
          {t("imports.columns_by_hand")}
        </div>
      ) : null}
      <div className="row short-fields">
        {table.sheets.length > 1 ? (
          <Field label={t("imports.sheet")}>
            <select value={table.sheet} disabled={pending} onChange={(e) => onRead(e.target.value, "")}>
              {table.sheets.map((sheet) => (
                <option key={sheet}>{sheet}</option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label={t("imports.header_row")}>
          <input
            inputMode="numeric"
            value={headerRow}
            disabled={pending}
            onChange={(e) => setHeaderRow(e.target.value.replace(/\D/g, "").slice(0, 5))}
            onBlur={() => {
              if (headerRow && headerRow !== String(table.header_row)) onRead(table.sheet, headerRow);
            }}
          />
        </Field>
      </div>

      <h3 className="import-part">{t("imports.defaults_title")}</h3>
      <p className="muted small">{t("imports.defaults_hint")}</p>
      <div className="row short-fields">
        {table.defaults.map((field) => (
          <Field key={field} label={`${label(field)}${table.required.includes(field) && !used.has(field) ? " *" : ""}`}>
            <select
              value={mapping.defaults[field] ?? ""}
              onChange={(e) => {
                const value = e.target.value;
                setMapping((old) => ({ ...old, defaults: { ...old.defaults, [field]: value } }));
              }}
            >
              <option value="">—</option>
              {options(field)}
            </select>
          </Field>
        ))}
      </div>
      {table.kind === "stock" ? (
        <label className="check">
          <input
            type="checkbox"
            checked={mapping.own_lots}
            onChange={(e) => {
              const own = e.target.checked;
              setMapping((old) => ({ ...old, own_lots: own }));
            }}
          />{" "}
          {t("imports.own_lots")}
        </label>
      ) : null}
      {unclearDates ? (
        <Field label={t("imports.date_order")}>
          <select
            value={mapping.date_order}
            onChange={(e) => {
              const order = e.target.value as ImportMapping["date_order"];
              setMapping((old) => ({ ...old, date_order: order }));
            }}
          >
            <option value="dmy">{t("imports.date_dmy")}</option>
            <option value="mdy">{t("imports.date_mdy")}</option>
          </select>
        </Field>
      ) : null}

      <h3 className="import-part">{t("imports.columns_table")}</h3>
      <table>
        <thead>
          <tr>
            <th>{t("imports.column")}</th>
            <th>{t("imports.samples")}</th>
            <th>{t("imports.target")}</th>
          </tr>
        </thead>
        <tbody>
          {table.columns.map((column, index) => {
            const target = mapping.columns[column.key] ?? "";
            const name = column.title || t("imports.no_title", { letter: column.letter });
            return (
              <tr key={column.key}>
                <td id={`${id}-${index}`}>{name}</td>
                <td className="muted small">{column.samples.join(" · ") || "—"}</td>
                <td>
                  <select
                    aria-labelledby={`${id}-${index}`}
                    value={target}
                    onChange={(e) => setColumn(column.key, e.target.value)}
                  >
                    <option value="">{t("imports.not_loaded")}</option>
                    {table.targets.map((code) => (
                      <option key={code} value={code} disabled={code !== target && used.has(code)}>
                        {label(code)}
                      </option>
                    ))}
                  </select>
                  {target && column.source === "model" && target === table.mapping.columns[column.key] ? (
                    <div className="muted small">{t("imports.by_model")}</div>
                  ) : null}
                  {unknown(target, column.values).map((value) => (
                    <Field key={value} label={t("imports.value_unknown", { value })}>
                      <select
                        value={mapping.values[target]?.[value] ?? "?"}
                        onChange={(e) => setValue(target, value, e.target.value)}
                      >
                        <option value="?">{t("imports.value_choose")}</option>
                        <option value="">{t("imports.value_empty")}</option>
                        {options(target)}
                      </select>
                    </Field>
                  ))}
                  {column.more_values && table.choices[target] ? (
                    <div className="muted small">{t("imports.more_values", { count: column.more_values })}</div>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {missing.length ? (
        <p className="alert warn">{t("imports.missing", { fields: missing.map(label).join(", ") })}</p>
      ) : null}
      <ErrorMessage error={error} />
      <div className="actions">
        <button type="button" disabled={pending || missing.length > 0} onClick={() => onCheck(mapping)}>
          {t("imports.check_rows")}
        </button>
        <button type="button" className="secondary" disabled={pending} onClick={onCancel}>
          {t("common.cancel")}
        </button>
      </div>
    </Card>
  );
}
