import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { Company, JournalEntry } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Avatar, ImagePicker } from "../../components/images";
import { TimeZoneSelect } from "../../components/TimeZoneSelect";
import { Card, ErrorMessage, Field, FloatField, IconButton, Loading, Modal } from "../../components/ui";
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

// § 3.1.8: additional profile fields that may be put into the public card.
const PUBLIC_FIELDS = [
  "country",
  "legal_name",
  "legal_form",
  "identifiers",
  "legal_address",
  "phone",
  "email",
  "website",
  "description",
] as const;

type PublicField = (typeof PUBLIC_FIELDS)[number];
type Columns = [PublicField[], PublicField[]];

/** How many fields stand beside the picture under the name and the ID before the second column
 * is begun (the agent's choice: what fits the height of the picture). */
const FIRST_COLUMN = 3;

/** May set what is public (§ 3.1.8): the top authority or full rights, as the server checks. */
export function useMayPublish(): boolean {
  const company = useCompany();
  return Boolean(company.employment?.is_top_authority || company.employment?.has_full_rights);
}

/** The public card of the company, put together as from a set of blocks (customer's decisions
 * of 31.12.2026): the logo, the name and the ID stand always; a filled field of the company is
 * added by its plus and taken out by its cross. The fields stand in two columns beside the
 * picture and are dragged — within a column and from one to the other; the card shows at once
 * how others find it by the exact ID (§ 3.5.3). Nothing is typed here: the fields are filled in
 * the card of the company. */
export function PublicCardWindow({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const save = useCommand<{ fields: string[]; split: number; expected_version: number }, unknown>(
    `/c/${company.public_id}/public-fields`,
    "PUT",
  );
  const [columns, setColumns] = useState<Columns>(() => {
    const all = (company.public_fields ?? []).filter((key): key is PublicField => (PUBLIC_FIELDS as readonly string[]).includes(key));
    // A card put together before the columns: the second one begins where the first is full.
    const split = company.public_split ?? Math.min(all.length, FIRST_COLUMN);
    return [all.slice(0, split), all.slice(split)];
  });
  const [dragged, setDragged] = useState<PublicField | null>(null);
  const chosen = [...columns[0], ...columns[1]];
  // What a field shows, as the company has named it (customer's remark of 31.12.2026): every
  // identifier under its own name («ИНН»), the number under whose it is («Директор»), the
  // country by its name. The general name of a field stands only where it has no own one.
  const rows = (key: PublicField): [string, string][] =>
    key === "identifiers"
      ? company.identifiers.filter((x) => x.value).map((x): [string, string] => [x.type || t("company.identifiers"), x.value])
      : key === "phone"
        ? [[company.phone_label || t("company.phone"), company.phone]]
        : key === "country"
          ? [[t("company.country"), company.country && (countries(i18n.language).find((c) => c.code === company.country)?.name ?? company.country)]]
          : [[t(`company.${key}`), company[key]]];
  const value = (key: PublicField) => rows(key).some(([, text]) => text);
  /** Puts a field into a column at a place; the same place changes nothing. */
  const put = (key: PublicField, to: 0 | 1, at: number) =>
    setColumns((before) => {
      const next: Columns = [before[0].filter((x) => x !== key), before[1].filter((x) => x !== key)];
      next[to].splice(Math.max(0, Math.min(at, next[to].length)), 0, key);
      return next[0].join() === before[0].join() && next[1].join() === before[1].join() ? before : next;
    });
  // A field follows the pointer — a mouse or a finger: over another field it takes the place
  // before or after it, over the free room of a column it goes to its end.
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragged) return;
    const under = document.elementFromPoint(event.clientX, event.clientY);
    const column = under?.closest<HTMLElement>("[data-column]");
    if (!column) return;
    const to = column.dataset.column === "1" ? 1 : 0;
    const fact = under?.closest<HTMLElement>("[data-fact]");
    const over = fact?.dataset.fact as PublicField | undefined;
    if (over === dragged) return;
    if (!fact || !over) return put(dragged, to, columns[to].filter((x) => x !== dragged).length);
    const box = fact.getBoundingClientRect();
    const index = columns[to].filter((x) => x !== dragged).indexOf(over);
    put(dragged, to, event.clientY < box.top + box.height / 2 ? index : index + 1);
  };
  // The same by the keys: the arrows move a field up and down and from a column to the other.
  const byKey = (event: KeyboardEvent<HTMLDivElement>, key: PublicField, column: 0 | 1, index: number) => {
    const steps: Record<string, [0 | 1, number]> = {
      ArrowUp: [column, index - 1],
      ArrowDown: [column, index + 1],
      ArrowLeft: [0, columns[0].length],
      ArrowRight: [1, columns[1].length],
    };
    const step = steps[event.key];
    if (!step || (event.key === "ArrowLeft" && column === 0) || (event.key === "ArrowRight" && column === 1)) return;
    event.preventDefault();
    put(key, step[0], step[1]);
  };
  const fact = (key: PublicField, column: 0 | 1, index: number) => (
    <div
      key={key}
      className={dragged === key ? "search-card-fact dragging" : "search-card-fact"}
      data-fact={key}
      data-testid={`public-${key}`}
      tabIndex={0}
      title={t("company.public_card_drag")}
      onKeyDown={(event) => byKey(event, key, column, index)}
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragged(key);
      }}
      onPointerMove={follow}
      onPointerUp={() => setDragged(null)}
      onPointerCancel={() => setDragged(null)}
    >
      <div>
        {rows(key).map(([label, text], line) => (
          <Fragment key={line}>
            <span className="muted small">{label}</span>
            <span>{text}</span>
          </Fragment>
        ))}
      </div>
      <button
        type="button"
        className="mini-tool"
        aria-label={`${t("company.public_card_remove")}: ${t(`company.${key}`)}`}
        title={t("company.public_card_remove")}
        onClick={() => setColumns([columns[0].filter((x) => x !== key), columns[1].filter((x) => x !== key)])}
      >
        ×
      </button>
    </div>
  );
  const rest = PUBLIC_FIELDS.filter((key) => !chosen.includes(key));
  return (
    <Modal roomy title={t("company.public_card")} info={t("company.public_hint")} onClose={onClose}>
      <div className="stack">
        <div className={dragged ? "search-card moving" : "search-card"} data-testid="search-card">
          <Avatar file={company.logo ?? null} name={company.display_name} size={220} square />
          <div className="search-card-facts" data-column="0">
            <strong>{company.display_name}</strong>
            <div className="muted small">{company.public_id}</div>
            {columns[0].map((key, index) => fact(key, 0, index))}
          </div>
          <div className="search-card-facts" data-column="1">
            {columns[1].map((key, index) => fact(key, 1, index))}
          </div>
        </div>
        {rest.length ? (
          <div className="public-rest" role="group" aria-label={t("company.public_card_add")}>
            <span className="muted small">{t("company.public_card_add")}</span>
            <div className="public-chips">
              {rest.map((key) => (
                // A field not filled yet has nothing to show: it is filled in the card first. A
                // field added stands in the first column while it has room, then in the second.
                <button
                  key={key}
                  type="button"
                  className="public-chip"
                  disabled={!value(key)}
                  title={value(key) ? undefined : t("company.public_card_not_filled")}
                  onClick={() => (columns[0].length < FIRST_COLUMN ? put(key, 0, columns[0].length) : put(key, 1, columns[1].length))}
                >
                  + {t(`company.${key}`)}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button
            type="button"
            disabled={save.pending}
            onClick={async () => {
              if ((await save.run({ fields: chosen, split: columns[0].length, expected_version: company.version })) !== null) {
                await client.invalidateQueries({ queryKey: ["company", company.public_id] });
                onClose();
              }
            }}
          >
            {t("common.save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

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
  beside,
}: {
  /** What stands in the line of «Save» and «Cancel», after them. */
  beside?: ReactNode;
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
  if (onClose) {
    return (
      <form className="company-card" onSubmit={submit}>
        <div className="company-facts">
          <div className="facts-edit">
            {line(
              t("company.name"),
              <input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />,
            )}
            {plain("legal_name")}
            {
              <textarea
                rows={2}
                className="whole"
                value={extra.description}
                aria-label={t("company.description")}
                placeholder={t("company.description")}
                onChange={(e) => setExtra({ ...extra, description: e.target.value })}
              />
            }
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
            {plain("legal_form")}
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
              return pair;
            })}
            <button
              type="button"
              className="link"
              onClick={() => setExtra({ ...extra, identifiers: [...identifierRows, { type: "", value: "" }] })}
            >
              + {t("company.identifier_add")}
            </button>
            {
              <label className="whole">
                <span>{t("company.legal_address")}</span>
                <input value={extra.legal_address} onChange={(e) => setExtra({ ...extra, legal_address: e.target.value })} />
              </label>
            }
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
              return pair;
            })}
            <button
              type="button"
              className="link"
              onClick={() => setExtra({ ...extra, extra_phones: [...extra.extra_phones, { number: "", label: "" }] })}
            >
              + {t("company.phone_add")}
            </button>
            {plain("email")}
            {plain("website")}
            {line(
              t("companies.timezone"),
              <TimeZoneSelect value={form.timezone} onChange={(timezone) => setForm({ ...form, timezone })} />,
              company.timezone ? undefined : t("companies.timezone_confirm"),
            )}
          </div>
          <ErrorMessage error={save.error} />
          <div className="actions">
            <button type="submit" disabled={save.pending}>
              {t("common.save")}
            </button>
            <button type="button" className="secondary" onClick={cancel}>
              {t("common.cancel")}
            </button>
            {beside}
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
