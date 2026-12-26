import { useTranslation } from "react-i18next";

import { useServiceWorks, useSystemWorks } from "./hooks";

/** The name of the work of a link: `system:<code>` or `work:<id>`. */
export function useWorkName() {
  const { i18n } = useTranslation();
  const system = useSystemWorks();
  const works = useServiceWorks();
  const lang = i18n.language.slice(0, 2);
  return (link: string) => {
    const known = system.data?.system_works.find((w) => `system:${w.code}` === link);
    return known ? (known.names[lang] ?? known.names.en ?? "") : (works.data?.works.find((w) => `work:${w.id}` === link)?.name ?? "");
  };
}

/** What a maintenance rule is for: a system work, a work of the catalog, or only a name (§ 9.1.5).
 * A work that another rule is for already — `taken` — is not offered: one rule per service
 * operation (decision of 11.11.2026). */
export function RuleWork({
  value,
  taken,
  label,
  disabled = false,
  onPick,
}: {
  value: string;
  taken: string[];
  /** The name of the field for a screen reader, when no label stands around it. */
  label?: string;
  disabled?: boolean;
  onPick: (link: string, name: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const system = useSystemWorks();
  const works = useServiceWorks();
  const nameOf = useWorkName();
  const lang = i18n.language.slice(0, 2);
  const free = (link: string) => link === value || !taken.includes(link);
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onPick(e.target.value, nameOf(e.target.value))}>
      <option value="">{t("service.rule_own")}</option>
      <optgroup label={t("service.system_work")}>
        {(system.data?.system_works ?? [])
          .filter((w) => free(`system:${w.code}`))
          .map((w) => (
            <option key={w.code} value={`system:${w.code}`}>
              {w.names[lang] ?? w.names.en}
            </option>
          ))}
      </optgroup>
      <optgroup label={t("service.catalog")}>
        {(works.data?.works ?? [])
          .filter((w) => !w.system_work && free(`work:${w.id}`))
          .map((w) => (
            <option key={w.id} value={`work:${w.id}`}>
              {w.name}
            </option>
          ))}
      </optgroup>
    </select>
  );
}
