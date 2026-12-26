import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { DueRule } from "../../api/types";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { dueState, dueText } from "./groups";

/** The mark of a vehicle whose maintenance is required or soon, in the lists of the park and of
 * the garage (customer's decision of 26.12.2026): it does not depend on «Service» and forbids
 * nothing (§ 9.1.13). It stands under the mileage, the second line of a row that has two anyway
 * (customer's remark of the same day). The column of the mileage may be put off by its user:
 * the row has the mark under the name as well, shown only then — PROPOSAL (agent). What is to be
 * done and by when is under the pointer; pressed, the mark opens the maintenance of the vehicle. */
export function DueMark({ rules }: { rules: DueRule[] | undefined }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const first = rules?.[0];
  if (!rules || !first) return null;
  const state = dueState(rules);
  const text = t(`upkeep.mark_${state}`);
  const what = rules.map((r) => `${r.name}: ${dueText(r, r.unit, t, i18n.language)}`);
  return (
    <div className="due-line">
      <Link
        className="badge warn due-mark"
        to={companyPath(company, `/vehicles/${first.vehicle_card_id}?tab=service`)}
        aria-label={`${text}. ${what.join("; ")}`}
        data-tip={what.join("\n")}
      >
        {text}
      </Link>
    </div>
  );
}

/** Narrows the list to the marked vehicles. While there are none, it is not shown — unless it
 * is pressed: a list narrowed by it must be widened again. */
export function DueSwitch({ count, on, onChange }: { count: number; on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  if (!count && !on) return null;
  return (
    <button type="button" className="toggle-chip" aria-pressed={on} onClick={() => onChange(!on)}>
      {t("upkeep.mark_filter", { n: String(count) })}
    </button>
  );
}
