import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { currencies } from "../time";

/** A currency chosen by typing: the first letters of the code or a part of the name narrow the
 * list, and a short list is scrolled — not a choice among hundreds of lines (customer's remark
 * of 30.12.2026). */
export function CurrencyPicker({ value, onChange, label }: { value: string; onChange: (code: string) => void; label: string }) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  const all = useMemo(() => {
    const names = new Intl.DisplayNames([i18n.language], { type: "currency" });
    return currencies().map((code) => ({ code, name: names.of(code) ?? code }));
  }, [i18n.language]);
  const needle = typed.trim().toLowerCase();
  const byCode = all.filter((c) => c.code.toLowerCase().startsWith(needle));
  const byName = needle ? all.filter((c) => !byCode.includes(c) && c.name.toLowerCase().includes(needle)) : [];
  const found = [...byCode, ...byName];
  return (
    <div className="currency-picker">
      <input
        autoFocus
        aria-label={label}
        placeholder={t("money.currency_search")}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          // Enter takes the first found one and does not send the form.
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (found[0]) onChange(found[0].code);
        }}
      />
      <div className="currency-list" role="listbox" aria-label={label}>
        {found.map((c) => (
          <button key={c.code} type="button" role="option" aria-selected={c.code === value} onClick={() => onChange(c.code)}>
            <strong>{c.code}</strong> <span className="muted">{c.name}</span>
          </button>
        ))}
        {found.length === 0 ? <p className="muted small">{t("money.currency_none_found")}</p> : null}
      </div>
    </div>
  );
}
