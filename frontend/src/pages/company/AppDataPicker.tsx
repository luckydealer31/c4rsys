import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import type { AppData, AppDataChoice } from "../../api/types";
import { ErrorMessage, Info, Loading } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { basicOf, fieldsOf, isBasic, marked, offered, useDataReference, type DataSection } from "./appData";

type Props = { value: AppDataChoice; onChange: (value: AppDataChoice) => void };

const GROUPS = ["main", "contacts", "documents", "money"] as const;

/** A mark over several fields: all of them, some of them or none. */
function Mark({
  chosen,
  total,
  disabled,
  label,
  onChange,
}: {
  chosen: number;
  total: number;
  disabled?: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        ref={(input) => {
          if (input) input.indeterminate = chosen > 0 && chosen < total;
        }}
        checked={total > 0 && chosen === total}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}

/** The first, simple choice (customer's decision of 28.12.2026): a mark gives a kind of data with
 * its basic fields; everything finer is under «More». */
export function AppDataPicker({ value, onChange, onMore }: Props & { onMore: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const reference = useDataReference();
  const title = useId();
  const sections = offered(reference.data?.sections ?? [], company.modules, value);
  return (
    <div className="app-data" role="group" aria-labelledby={title}>
      <div className="app-data-head">
        <span id={title}>{t("own_apps.data")}</span>
        <Info text={t("own_apps.data_info")} />
        <button
          type="button"
          className="link"
          aria-label={`${t("apps.more")}: ${t("own_apps.data")}`}
          disabled={!reference.data}
          onClick={onMore}
        >
          {t("apps.more")}
        </button>
      </div>
      {reference.isLoading ? <Loading /> : null}
      <ErrorMessage error={reference.error as ApiError | null} />
      {sections.map((section) => {
        const codes = value[section.data] ?? [];
        const papers = section.data === "client_documents";
        return (
          <div key={section.data} className={papers ? "app-data-line under" : "app-data-line"}>
            <label className="check">
              <input
                type="checkbox"
                checked={codes.length > 0}
                disabled={papers && !value.clients}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? marked(value, section, basicOf(section), true)
                      : marked(value, section, codes, false),
                  )
                }
              />
              {t(`app_data.${section.data}`)}
            </label>
            {codes.length && !isBasic(section, codes) ? (
              <span className="muted small">
                {t("own_apps.fields_chosen", { chosen: codes.length, total: fieldsOf(section).length })}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** «More»: every field of every kind by itself, in the same window as a page of its own. The code
 * a developer asks for stands beside the name of a field. */
export function AppDataFields({ value, onChange, onDone }: Props & { onDone: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const reference = useDataReference();
  const [kind, setKind] = useState<AppData>("clients");
  // Another kind is read from its beginning, however far the previous one was scrolled.
  const page = useRef<HTMLDivElement>(null);
  const before = useRef(kind);
  useEffect(() => {
    if (before.current !== kind) page.current?.closest(".modal-body")?.scrollTo({ top: 0 });
    before.current = kind;
  }, [kind]);
  const sections = offered(reference.data?.sections ?? [], company.modules, value);
  const parts = (data: AppData): DataSection[] =>
    sections.filter((one) => one.data === data || (data === "clients" && one.data === "client_documents"));
  const count = (data: AppData) => {
    const own = parts(data);
    return {
      chosen: own.reduce((sum, one) => sum + (value[one.data]?.length ?? 0), 0),
      total: own.reduce((sum, one) => sum + fieldsOf(one).length, 0),
    };
  };
  const open = parts(kind);
  const main = open.find((one) => one.data === kind);
  return (
    <div className="app-fields" ref={page}>
      <nav className="app-fields-kinds" aria-label={t("own_apps.data")}>
        {sections
          .filter((one) => one.data !== "client_documents")
          .map((one) => (
            <button
              key={one.data}
              type="button"
              aria-current={one.data === kind ? "true" : undefined}
              onClick={() => setKind(one.data)}
            >
              <span>{t(`app_data.${one.data}`)}</span>
              <span className="muted small">{t("own_apps.fields_count", count(one.data))}</span>
            </button>
          ))}
      </nav>
      <section aria-label={t(`app_data.${kind}`)}>
        <div className="app-fields-head">
          <h3>{t(`app_data.${kind}`)}</h3>
          {main && !isBasic(main, value[kind] ?? []) ? (
            <button
              type="button"
              className="link"
              onClick={() => onChange({ ...value, [kind]: basicOf(main) })}
            >
              {t("own_apps.fields_basic")}
            </button>
          ) : null}
        </div>
        {GROUPS.map((group) => {
          const section = open.find((one) => one.codes.some((code) => code.group === group));
          const fields = section?.codes.filter((one) => one.group === group) ?? [];
          if (!section || !fields.length) return null;
          const chosen = value[section.data] ?? [];
          const closed = section.data === "client_documents" && !value.clients;
          return (
            <fieldset key={group} className="app-fields-group">
              <legend>
                <Mark
                  chosen={fields.filter((one) => chosen.includes(one.code)).length}
                  total={fields.length}
                  disabled={closed}
                  label={t(`own_apps.group_${group}`)}
                  onChange={(on) => onChange(marked(value, section, fields.map((one) => one.code), on))}
                />
              </legend>
              {closed ? <p className="muted small">{t("own_apps.group_documents_closed")}</p> : null}
              <div className="app-fields-list">
                {fields.map((one) => (
                  <label key={one.code} className="check">
                    <input
                      type="checkbox"
                      checked={chosen.includes(one.code)}
                      disabled={closed}
                      onChange={(event) => onChange(marked(value, section, [one.code], event.target.checked))}
                    />
                    <span>
                      {t(`api_codes.${one.code.replaceAll(".", "__")}`)}
                      <code>{one.code}</code>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </section>
      <div className="actions">
        <button type="button" onClick={onDone}>
          {t("own_apps.done")}
        </button>
      </div>
    </div>
  );
}
