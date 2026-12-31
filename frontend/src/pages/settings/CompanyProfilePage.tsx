import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { Company, JournalEntry } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Avatar, ImagePicker } from "../../components/images";
import { TimeZoneSelect } from "../../components/TimeZoneSelect";
import { Card, ErrorMessage, Field, FloatField, IconButton, Info, Loading, Modal } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { deviceTimeZone, formatMoment } from "../../time";

// The actual address is not a field of the company: the offices are its locations (customer's
// decision of 30.12.2026). What was written there before stays stored and is not shown.
type RequisiteField = "legal_name" | "legal_form" | "legal_address" | "email" | "website";

type Requisites = Pick<
  Company,
  RequisiteField | "country" | "description" | "identifiers" | "phone" | "phone_label" | "extra_phones"
>;

function requisitesOf(company: Company): Requisites {
  return {
    legal_name: company.legal_name,
    legal_form: company.legal_form,
    legal_address: company.legal_address,
    phone: company.phone,
    phone_label: company.phone_label,
    extra_phones: company.extra_phones,
    email: company.email,
    website: company.website,
    country: company.country,
    description: company.description,
    identifiers: company.identifiers,
  };
}

// § 3.1.8: additional profile fields that may be made public. The tick of each stands beside
// the field itself, in the form of the card of the company (customer's decision of 31.12.2026).
const PUBLIC_FIELDS = [
  "legal_name",
  "legal_form",
  "identifiers",
  "legal_address",
  "phone",
  "email",
  "website",
  "description",
] as const;

/** § 3.5.2: initiator, time, changed fields with the old and new values. */
export function ProfileHistoryCard() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const history = useApi<{ history: JournalEntry[] }>(
    ["profile-history", company.public_id, company.version],
    `/c/${company.public_id}/profile-history`,
  );
  const zone = company.timezone ?? deviceTimeZone();
  const value = (v: unknown, field: string) => {
    if (field === "public_fields" && Array.isArray(v))
      return v.length ? v.map((x) => t(`company.${String(x)}`)).join(", ") : "—";
    // Further phones: «number (whose)», not the stored structure.
    if (field === "extra_phones" && Array.isArray(v))
      return v.length
        ? (v as { number?: string; label?: string }[]).map((x) => (x.label ? `${x.number} (${x.label})` : x.number)).join(", ")
        : "—";
    return v === null || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v);
  };
  return (
    <Card title={t("company.history")}>
      {history.isLoading ? <Loading /> : null}
      <table>
        <thead>
          <tr>
            <th>{t("history.when")}</th>
            <th>{t("history.author")}</th>
            <th>{t("company.history_changes")}</th>
          </tr>
        </thead>
        <tbody>
          {(history.data?.history ?? []).map((entry) => (
            <tr key={entry.id}>
              <td className="small">{formatMoment(entry.occurred_at, zone, i18n.language)}</td>
              <td className="small">{entry.actor.name || entry.actor.user_id || "—"}</td>
              <td className="small">
                {entry.action === "company.created" ? t("company.history_created") : null}
                {entry.action !== "company.created"
                  ? Object.keys(entry.after ?? {}).map((key) => (
                      <div key={key}>
                        {t(`company.${key}`, { defaultValue: key })}: {value(entry.before?.[key], key)} →{" "}
                        {value(entry.after?.[key], key)}
                      </div>
                    ))
                  : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Codes that are no longer in use and repeat the name of a current country — «SU» is shown as
 * Russia, «DD» as Germany and so on: without them a country is listed once. */
const RETIRED = ["AN", "HV", "DY", "BU", "ZR", "CS", "YU", "DD", "FX", "UK", "NH", "RH", "SU", "TP", "VD", "YD"];

/** Country codes known to the browser (ISO 3166-1 alpha-2), by their names in the language. */
export function countries(locale: string): { code: string; name: string }[] {
  const names = new Intl.DisplayNames([locale], { type: "region" });
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const pseudo = new Set(["EU", "EZ", "UN", "QO", "XA", "XB", "ZZ", ...RETIRED]);
  const result: { code: string; name: string }[] = [];
  for (const a of letters) {
    for (const b of letters) {
      const code = a + b;
      const name = names.of(code);
      if (name && name !== code && !pseudo.has(code)) result.push({ code, name });
    }
  }
  return result.sort((x, y) => x.name.localeCompare(y.name, locale));
}

/** Company profile form: display name, logo (§ 3.1.1), time zone (§ 3.1.6, § 22.1.4), main
 * currency (§ 22.1.7) and, in the settings, the optional data of § 3.1.5. */
export function CompanyProfileForm({
  onSaved,
  withRequisites = false,
  onClose,
}: {
  onSaved?: () => void;
  withRequisites?: boolean;
  /** The form stands in a window: it is open at once, and saving or cancelling closes it. */
  onClose?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const client = useQueryClient();
  const [extra, setExtra] = useState<Requisites>(requisitesOf(company));
  const [form, setForm] = useState({
    display_name: company.display_name,
    logo: company.logo,
    timezone: company.timezone ?? deviceTimeZone(),
    main_currency: company.main_currency ?? "",
  });
  const [saved, setSaved] = useState(false);
  const save = useCommand<Record<string, unknown>, { company: Company }>(
    `/c/${company.public_id}`,
    "PATCH",
  );
  // What is public is a command of its own, for whoever may set it (§ 3.1.8): the top authority
  // or full rights, as the server checks.
  const publish = useCommand<{ fields: string[]; expected_version: number }, unknown>(`/c/${company.public_id}/public-fields`, "PUT");
  const mayPublish = Boolean(company.employment?.is_top_authority || company.employment?.has_full_rights);
  const [shown, setShown] = useState<string[]>(company.public_fields ?? []);
  const [preview, setPreview] = useState(false);
  // The settings open closed (customer's decision of 15.11.2026): nothing can be changed by a
  // stray key until «Edit»; saving or cancelling closes the form again. The setup wizard, where
  // the form is filled for the first time, stays open.
  const [editing, setEditing] = useState(!withRequisites || Boolean(onClose));
  const allowed = can("company.settings");
  const editable = allowed && editing;
  const initial = () => ({
    display_name: company.display_name,
    logo: company.logo,
    timezone: company.timezone ?? deviceTimeZone(),
    main_currency: company.main_currency ?? "",
  });
  function cancel() {
    setForm(initial());
    setExtra(requisitesOf(company));
    setEditing(false);
    onClose?.();
  }
  const text = (key: RequisiteField) => (
    <FloatField label={t(`company.${key}`)}>
      <input value={extra[key]} disabled={!editable} onChange={(e) => setExtra({ ...extra, [key]: e.target.value })} />
    </FloatField>
  );
  // Empty rows are dropped by the server, so a row added and left empty changes nothing.
  const identifierRows = extra.identifiers.length ? extra.identifiers : [{ type: "", value: "" }];
  const setIdentifier = (index: number, item: { type: string; value: string }) => {
    const items = [...identifierRows];
    items[index] = item;
    setExtra({ ...extra, identifiers: items });
  };
  const phoneRows = [{ number: extra.phone, label: extra.phone_label }, ...extra.extra_phones];
  const setPhone = (index: number, item: { number: string; label: string }) => {
    if (index === 0) setExtra({ ...extra, phone: item.number, phone_label: item.label });
    else setExtra({ ...extra, extra_phones: extra.extra_phones.map((x, i) => (i === index - 1 ? item : x)) });
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const changes: Record<string, unknown> = { expected_version: company.version };
    if (form.display_name !== company.display_name) changes.display_name = form.display_name;
    if (form.logo !== company.logo) changes.logo = form.logo ?? "";
    if (form.timezone !== company.timezone) changes.timezone = form.timezone;
    if (withRequisites) {
      const before = requisitesOf(company);
      for (const key of Object.keys(extra) as (keyof Requisites)[]) {
        if (JSON.stringify(extra[key]) !== JSON.stringify(before[key])) changes[key] = extra[key];
      }
    }
    const done = await save.run(changes);
    if (done !== null) {
      await client.invalidateQueries({ queryKey: ["company", company.public_id] });
      const before = company.public_fields ?? [];
      if (mayPublish && onClose && (before.length !== shown.length || shown.some((key) => !before.includes(key)))) {
        const fields = PUBLIC_FIELDS.filter((key) => shown.includes(key));
        if ((await publish.run({ fields, expected_version: done.company.version })) === null) return;
        await client.invalidateQueries({ queryKey: ["company", company.public_id] });
      }
      setSaved(true);
      if (withRequisites) setEditing(false);
      onSaved?.();
      onClose?.();
    }
  }

  const form_ = (
      <form className="stack" onSubmit={submit}>
        <p className="muted small card-head" style={{ justifyContent: "space-between", alignItems: "center", display: onClose ? "none" : undefined }}>
          {company.public_id}
          {allowed && !editing ? (
            <IconButton
              icon="edit"
              label={t("common.edit")}
              onClick={() => {
                setSaved(false);
                setEditing(true);
              }}
            />
          ) : null}
        </p>
        <Field label={t("companies.logo")}>
          <ImagePicker
            purpose="company_logo"
            value={form.logo}
            name={form.display_name}
            square
            disabled={!editable}
            onChange={(logo) => setForm({ ...form, logo })}
          />
        </Field>
        {/* The fields go in pairs, in the order of the customer (14.11.2026); the caption of a
            field stands inside it, not above. */}
        <div className="form-grid">
          <FloatField label={t("companies.display_name")}>
            <input
              value={form.display_name}
              disabled={!editable}
              onChange={(e) => setForm({ ...form, display_name: e.target.value })}
            />
          </FloatField>
          {withRequisites ? (
            <>
              {text("legal_name")}
              {text("legal_form")}
              <FloatField label={t("company.country")}>
                <select
                  value={extra.country}
                  disabled={!editable}
                  onChange={(e) => setExtra({ ...extra, country: e.target.value })}
                >
                  <option value="">—</option>
                  {countries(i18n.language).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </FloatField>
              {text("legal_address")}
            </>
          ) : null}
        </div>
        {withRequisites ? (
          <>
            {/* One row at first; further ones are added by the button when needed. */}
            <div>
              <div className="muted small" style={{ marginBottom: 4 }}>
                {t("company.identifiers")}
              </div>
              {identifierRows.map((item, index) => (
                <div className="form-grid" key={index} style={{ marginBottom: 8 }}>
                  <FloatField label={`${t("company.identifier_type")}${index ? ` ${index + 1}` : ""}`}>
                    <input
                      value={item.type}
                      disabled={!editable}
                      onChange={(e) => setIdentifier(index, { ...item, type: e.target.value })}
                    />
                  </FloatField>
                  <FloatField label={`${t("company.identifier_value")}${index ? ` ${index + 1}` : ""}`}>
                    <input
                      value={item.value}
                      disabled={!editable}
                      onChange={(e) => setIdentifier(index, { ...item, value: e.target.value })}
                    />
                  </FloatField>
                </div>
              ))}
              {editable ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => setExtra({ ...extra, identifiers: [...identifierRows, { type: "", value: "" }] })}
                >
                  + {t("company.identifier_add")}
                </button>
              ) : null}
            </div>
            <div className="form-grid">
              {text("email")}
              {text("website")}
            </div>
            {/* The phones of the company (decision of 14.11.2026): the first row is the main
                number, the next ones are further numbers; each with whose it is. */}
            <div>
              {phoneRows.map((item, index) => (
                <div className="form-grid" key={index} style={{ marginBottom: 8 }}>
                  <FloatField label={`${t("company.phone")} ${index + 1}`}>
                    <input
                      type="tel"
                      value={item.number}
                      disabled={!editable}
                      onChange={(e) => setPhone(index, { ...item, number: e.target.value })}
                    />
                  </FloatField>
                  <FloatField label={`${t("company.phone_label")} ${index + 1}`}>
                    <input
                      value={item.label}
                      disabled={!editable}
                      onChange={(e) => setPhone(index, { ...item, label: e.target.value })}
                    />
                  </FloatField>
                </div>
              ))}
              {editable ? (
                <button
                  type="button"
                  className="link"
                  onClick={() => setExtra({ ...extra, extra_phones: [...extra.extra_phones, { number: "", label: "" }] })}
                >
                  + {t("company.phone_add")}
                </button>
              ) : null}
            </div>
            <FloatField label={t("company.description")}>
              <textarea
                rows={3}
                value={extra.description}
                disabled={!editable}
                onChange={(e) => setExtra({ ...extra, description: e.target.value })}
              />
            </FloatField>
          </>
        ) : null}
        <div className="form-grid">
          <FloatField
            label={t("companies.timezone")}
            hint={company.timezone ? undefined : t("companies.timezone_confirm")}
          >
            <TimeZoneSelect
              value={form.timezone}
              disabled={!editable}
              onChange={(timezone) => setForm({ ...form, timezone })}
            />
          </FloatField>
        </div>
        <ErrorMessage error={save.error} />
        {saved ? <div className="alert ok">{t("common.saved")}</div> : null}
        {editable ? (
          <div className="actions">
            <button type="submit" disabled={save.pending}>
              {t("common.save")}
            </button>
            {withRequisites ? (
              <button type="button" className="secondary" onClick={cancel}>
                {t("common.cancel")}
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
  );
  // In the card of the company the fields are changed where they are read; two of them stand in
  // a line, a caption above each, the description takes the whole width, the logo is at the
  // right of the card (customer's remarks of 29 and 30.12.2026).
  const line = (label: string, control: ReactNode, hint?: string) => (
    <label>
      <span>{label}</span>
      {control}
      {hint ? <small className="muted">{hint}</small> : null}
    </label>
  );
  const plain = (key: RequisiteField) =>
    line(
      t(`company.${key}`),
      <input value={extra[key]} onChange={(e) => setExtra({ ...extra, [key]: e.target.value })} />,
    );
  // The tick «public» beside a field that may be shown to others (customer's decision of
  // 31.12.2026): the field gives it a little of its width.
  const open = (key: (typeof PUBLIC_FIELDS)[number], field: ReactNode, whole = false) =>
    mayPublish ? (
      <div className={whole ? "public-field whole" : "public-field"}>
        {field}
        {/* No word by the tick (customer's remark of 31.12.2026): what it does is said on hover
            and under the «i» of the form. */}
        <label className="public-tick" title={`${t("company.public_tick")}: ${t("company.public_tick_hint")}`}>
          <input
            type="checkbox"
            aria-label={`${t("company.public_tick")}: ${t(`company.${key}`)}`}
            checked={shown.includes(key)}
            onChange={() => setShown(shown.includes(key) ? shown.filter((x) => x !== key) : [...shown, key])}
          />
        </label>
      </div>
    ) : (
      field
    );
  // The card as others find it by the ID, from what stands in the form now — saved or not.
  const seen: [string, string][] = PUBLIC_FIELDS.filter((key) => shown.includes(key))
    .map((key): [string, string] => [
      t(`company.${key}`),
      key === "identifiers"
        ? extra.identifiers
            .filter((x) => x.type.trim() || x.value.trim())
            .map((x) => `${x.type}: ${x.value}`)
            .join(", ")
        : extra[key],
    ])
    .filter(([, value]) => value.trim());
  if (onClose) {
    return (
      <form className="company-card" onSubmit={submit}>
        <div className="company-facts">
          <div className="facts-edit">
            {mayPublish ? (
              <div className="whole public-head">
                <button type="button" className="secondary small-button" onClick={() => setPreview(true)}>
                  {t("company.search_card")}
                </button>
                <Info text={t("company.public_hint")} />
              </div>
            ) : null}
            {preview ? (
              <Modal title={t("company.search_card")} info={t("company.search_card_hint")} onClose={() => setPreview(false)}>
                {/* The picture, large, and what is known beside it, not under it (customer's
                    remark of 31.12.2026). */}
                <div className="search-card" data-testid="search-card">
                  <Avatar file={form.logo ?? null} name={form.display_name} size={160} square />
                  <div className="search-card-facts">
                    <strong>{form.display_name}</strong>
                    <div className="muted small">
                      {company.public_id}
                      {extra.country ? ` · ${countries(i18n.language).find((c) => c.code === extra.country)?.name ?? extra.country}` : ""}
                    </div>
                    {seen.map(([label, value]) => (
                      <div key={label} className="search-card-fact">
                        <span className="muted small">{label}</span>
                        <span>{value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </Modal>
            ) : null}
            {line(
              t("company.name"),
              <input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />,
            )}
            {open("legal_name", plain("legal_name"))}
            {open(
              "description",
              <textarea
                rows={2}
                className="whole"
                value={extra.description}
                aria-label={t("company.description")}
                placeholder={t("company.description")}
                onChange={(e) => setExtra({ ...extra, description: e.target.value })}
              />,
              true,
            )}
            {line(
              t("company.country"),
              <select value={extra.country} onChange={(e) => setExtra({ ...extra, country: e.target.value })}>
                <option value="">—</option>
                {countries(i18n.language).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>,
            )}
            {open("legal_form", plain("legal_form"))}
            {identifierRows.map((item, index) => {
              const pair = (
              <div className="facts-pair" key={`id${index}`}>
                <input
                  value={item.type}
                  aria-label={`${t("company.identifier_type")}${index ? ` ${index + 1}` : ""}`}
                  placeholder={t("company.identifier_type")}
                  onChange={(e) => setIdentifier(index, { ...item, type: e.target.value })}
                />
                <input
                  value={item.value}
                  aria-label={`${t("company.identifier_value")}${index ? ` ${index + 1}` : ""}`}
                  placeholder={t("company.identifier_value")}
                  onChange={(e) => setIdentifier(index, { ...item, value: e.target.value })}
                />
              </div>
              );
              // One tick for all the identifiers, beside the first of them.
              return index === 0 ? <Fragment key="id0">{open("identifiers", pair)}</Fragment> : pair;
            })}
            <button
              type="button"
              className="link"
              onClick={() => setExtra({ ...extra, identifiers: [...identifierRows, { type: "", value: "" }] })}
            >
              + {t("company.identifier_add")}
            </button>
            {open(
              "legal_address",
              <label className="whole">
                <span>{t("company.legal_address")}</span>
                <input value={extra.legal_address} onChange={(e) => setExtra({ ...extra, legal_address: e.target.value })} />
              </label>,
              true,
            )}
            {phoneRows.map((item, index) => {
              const pair = (
              <div className="facts-pair" key={`phone${index}`}>
                <input
                  value={item.label}
                  aria-label={`${t("company.phone_label")} ${index + 1}`}
                  placeholder={t("company.phone_label")}
                  onChange={(e) => setPhone(index, { ...item, label: e.target.value })}
                />
                <input
                  type="tel"
                  value={item.number}
                  aria-label={`${t("company.phone")} ${index + 1}`}
                  placeholder={t("company.phone")}
                  onChange={(e) => setPhone(index, { ...item, number: e.target.value })}
                />
              </div>
              );
              return index === 0 ? <Fragment key="phone0">{open("phone", pair)}</Fragment> : pair;
            })}
            <button
              type="button"
              className="link"
              onClick={() => setExtra({ ...extra, extra_phones: [...extra.extra_phones, { number: "", label: "" }] })}
            >
              + {t("company.phone_add")}
            </button>
            {open("email", plain("email"))}
            {open("website", plain("website"))}
            {line(
              t("companies.timezone"),
              <TimeZoneSelect value={form.timezone} onChange={(timezone) => setForm({ ...form, timezone })} />,
              company.timezone ? undefined : t("companies.timezone_confirm"),
            )}
          </div>
          <ErrorMessage error={save.error ?? publish.error} />
          <div className="actions">
            <button type="submit" disabled={save.pending || publish.pending}>
              {t("common.save")}
            </button>
            <button type="button" className="secondary" onClick={cancel}>
              {t("common.cancel")}
            </button>
          </div>
        </div>
        <div className="company-logo-edit">
          <ImagePicker
            purpose="company_logo"
            value={form.logo}
            name={form.display_name}
            square
            size={320}
            onChange={(logo) => setForm({ ...form, logo })}
          />
        </div>
      </form>
    );
  }
  return <Card>{form_}</Card>;
}
