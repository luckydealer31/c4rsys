import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** The search of a section laid over a list that has no search of its own (customer's decision
 * of 13.12.2026: the search of the section works on every tab): a row of a table or of a list stays when
 * what it shows has the text asked for. The rows are not drawn anew — a row that does not fit
 * is hidden, and is looked at again whenever the list changes. */
export function RowSearch({ q, children }: { q: string; children: ReactNode }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [none, setNone] = useState(false);
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const needle = q.trim().toLowerCase();
    const look = () => {
      const rows = [...root.querySelectorAll<HTMLElement>("tbody > tr, .list-link")];
      let left = 0;
      for (const row of rows) {
        const fits = !needle || (row.textContent ?? "").toLowerCase().includes(needle);
        if (row.hidden === fits) row.hidden = !fits;
        if (fits) left += 1;
      }
      // The board of the service looks for its cards itself: one of them is found too.
      setNone(Boolean(needle) && rows.length > 0 && left === 0 && !root.querySelector(".board-card"));
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [q]);
  return (
    <div ref={box}>
      {children}
      {none ? <p className="muted">{t("rentals.none_found")}</p> : null}
    </div>
  );
}
