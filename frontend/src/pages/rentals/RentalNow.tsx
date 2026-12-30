import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { api, type ApiError } from "../../api/client";
import type { RentalBoard, RentalBoardRow } from "../../api/types";
import { Board, BoardCard, BoardColumn, cardFits, secondLine } from "../../components/Board";
import { minutesBetween, spell } from "../../components/spell";
import { ErrorMessage, Loading } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { clockText } from "../../time";
import { dueByVehicle, dueState } from "../service/groups";
import { useMaintenanceDue } from "../service/hooks";

/** What is to be done in the rental today, over the figures of its dashboard (customer's decision
 * of 26.12.2026): what to issue, what returns, what is late, and which vehicles stand free — the
 * longest idle first. */
export function RentalNow({ q }: { q: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const query = useQuery<RentalBoard, ApiError>({
    queryKey: ["rentals", company.public_id, "now"],
    queryFn: () => api<RentalBoard>(`/c/${company.public_id}/reports/rental/now`),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
  const due = dueByVehicle(useMaintenanceDue().data?.due ?? []);
  const board = query.data;
  const now = board?.now ?? "";
  const clock = (moment: string, zone: string) => clockText(moment, now, zone, i18n.language);
  const day = (moment: string, zone: string) =>
    new Intl.DateTimeFormat(i18n.language, { timeZone: zone, day: "2-digit", month: "2-digit" }).format(new Date(moment));
  const several = new Set([...(board ? [...board.issue.items, ...board.back.items, ...board.late.items, ...(board.free?.items ?? [])] : [])].map((x) => x.location)).size > 1;
  const marksOf = (marks: ReactNode[]) => (marks.some(Boolean) ? <span className="board-marks">{marks}</span> : null);
  const mark = (tone: string, text: string) => (
    <span key={text} className={`badge ${tone}`.trim()}>
      {text}
    </span>
  );
  const upkeep = (vehicle: string) => {
    const rules = due.get(vehicle);
    return rules?.length ? mark("warn", t(`upkeep.mark_${dueState(rules)}`)) : null;
  };
  const booked = (moment: string | null, zone: string) => (moment ? mark("", t("service.board_booking", { at: clock(moment, zone) })) : null);
  const fits = (row: RentalBoardRow) => cardFits(q, [row.vehicle_name, row.plate, row.plate.replace(/\s/g, ""), row.client, row.location, row.number]);

  const rental = (row: RentalBoardRow, marks: ReactNode[]) => {
    const second = secondLine(row.vehicle_name, row.plate, row.client);
    const what = t(row.booking ? "reports.board_booking" : "reports.board_rental", { number: row.number ?? "" });
    const lasts = row.booking && row.start && row.end ? t("reports.board_for", { time: spell(minutesBetween(row.start, row.end), t) }) : "";
    return (
      <BoardCard key={row.id} to={companyPath(company, `/rentals/${row.id}`)} name={row.vehicle_name} side={row.at ? clock(row.at, row.zone) : ""}>
        {second ? <span>{second}</span> : null}
        <span className="muted">{[what, lasts].filter(Boolean).join(", ")}</span>
        {several && row.location ? <span className="muted">{row.location}</span> : null}
        {marksOf(marks)}
      </BoardCard>
    );
  };
  const column = (id: "issue" | "back" | "late", title: string, marks: (row: RentalBoardRow) => ReactNode[]) => {
    const found = board?.[id];
    if (!found) return null;
    const rows = found.items.filter(fits);
    return (
      <BoardColumn
        id={id}
        title={title}
        count={found.count}
        shown={rows.length}
        rest={{ left: found.count - found.items.length, to: companyPath(company, "/rentals?tab=rentals") }}
      >
        {rows.map((row) => rental(row, marks(row)))}
      </BoardColumn>
    );
  };
  const free = board?.free?.items.filter((x) => cardFits(q, [x.vehicle_name, x.plate, x.plate.replace(/\s/g, ""), x.location])) ?? [];
  return (
    <section aria-labelledby="rental-now">
      {/* The name is not written (customer's remark of 31.12.2026): the columns say what they
          are; it stays for the reader of the screen. */}
      <h2 id="rental-now" className="sr-only">
        {t("reports.rental_now")}
      </h2>
      <ErrorMessage error={query.error} />
      {query.isLoading ? <Loading /> : null}
      {board ? (
        <Board>
          {column("issue", t("reports.board_issue"), (row) => [
            row.late ? mark("danger", t("reports.board_late", { time: spell(minutesBetween(row.at ?? now, now), t) })) : null,
            row.vehicle_state ? mark("danger", t(`reports.board_held_${row.vehicle_state}`)) : null,
            row.delivery ? mark("", t("reports.board_delivery")) : null,
            upkeep(row.vehicle_card_id),
          ])}
          {column("back", t("reports.board_back"), (row) => [booked(row.next_booking, row.zone), upkeep(row.vehicle_card_id)])}
          {column("late", t("reports.board_overdue"), (row) => [
            mark("danger", t("reports.board_overdue_by", { time: spell(minutesBetween(row.at ?? now, now), t) })),
            booked(row.next_booking, row.zone),
          ])}
          {board.free ? (
            <BoardColumn
              id="free"
              title={t("reports.board_free")}
              count={board.free.count}
              shown={free.length}
              rest={{ left: board.free.count - board.free.items.length, to: companyPath(company, "/rentals?tab=park") }}
            >
              {free.map((x) => {
                const second = secondLine(x.vehicle_name, x.plate, null);
                return (
                  <BoardCard key={x.vehicle_card_id} to={companyPath(company, `/vehicles/${x.vehicle_card_id}`)} name={x.vehicle_name} side={spell(minutesBetween(x.since, now), t)}>
                    {second ? <span>{second}</span> : null}
                    <span className="muted">{t("reports.board_idle_since", { day: day(x.since, x.zone) })}</span>
                    {several && x.location ? <span className="muted">{x.location}</span> : null}
                    {marksOf([booked(x.next_booking, x.zone), upkeep(x.vehicle_card_id)])}
                  </BoardCard>
                );
              })}
            </BoardColumn>
          ) : null}
        </Board>
      ) : null}
    </section>
  );
}
