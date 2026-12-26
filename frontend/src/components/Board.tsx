import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

/** A board of vehicles on a dashboard (customer's decisions of 26.12.2026): what is there now, in
 * columns; a card opens what it is about. One look for the service, the tyre fitting and the
 * rental. */
export function Board({ children }: { children: ReactNode }) {
  return <div className="vehicle-board">{children}</div>;
}

/** `count` — of all of them: a long column shows the first ones and says how many are left, during
 * a search too — it looks among the shown ones only. */
export function BoardColumn({
  id,
  title,
  count,
  shown,
  rest,
  children,
}: {
  id: string;
  title: string;
  count: number;
  shown: number;
  /** Where the others are. */
  rest?: { left: number; to: string };
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <section className="board-column" data-state={id} aria-labelledby={`board-${id}`}>
      <h3 id={`board-${id}`}>
        <span>{title}</span> <span className="muted">{count}</span>
      </h3>
      {children}
      {shown === 0 ? <p className="muted small">{t("service.board_empty")}</p> : null}
      {rest && rest.left > 0 ? (
        <Link className="small" to={rest.to}>
          {t("reports.board_rest", { left: rest.left })}
        </Link>
      ) : null}
    </section>
  );
}

export function BoardCard({ to, name, side, children }: { to: string; name: string; side: ReactNode; children: ReactNode }) {
  return (
    <Link className="board-card" to={to}>
      <span className="board-card-head">
        <strong>{name}</strong>
        <span className="muted">{side}</span>
      </span>
      {children}
    </Link>
  );
}

/** The line under the name: the plate, unless the name is made with it (§ 8.1.10), and whose
 * the vehicle is. */
export function secondLine(name: string, plate: string, whose: string | null | undefined): string {
  return [plate && !name.includes(plate) ? plate : "", whose].filter(Boolean).join(" · ");
}

/** Whether a card has every word of the search. */
export function cardFits(q: string, parts: (string | number | null | undefined)[]): boolean {
  const text = parts.filter((x) => x !== null && x !== undefined).join(" ").toLowerCase();
  const bare = text.replace(/-/g, "");
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word) || bare.includes(word));
}
