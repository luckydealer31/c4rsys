import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Calendar } from "./Calendar";
import { Icon } from "./icons";
import { useDismiss } from "./useDismiss";

const DAY = 86_400_000;
const SPANS = ["day", "week", "month"] as const;
type Span = (typeof SPANS)[number];
const utc = (date: string) => new Date(`${date}T00:00:00Z`).getTime();
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The days a span covers around its day: the day itself; a week with the day in the middle —
 * three days before and three after, as in the schedule; its calendar month. */
function daysOf(span: Span, day: string): [string, string] {
  if (span === "day") return [day, day];
  if (span === "week") return [iso(utc(day) - 3 * DAY), iso(utc(day) + 3 * DAY)];
  const at = new Date(utc(day));
  return [iso(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)), iso(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0))];
}

/** The days of a dashboard, chosen as in the schedule of the rental (customer's decision of
 * 30.12.2026): «Day», «Week», «Month» and the date with the arrows that turn it — a day, a week
 * of seven days or a calendar month; the calendar gives a day or a period of its own, which the
 * arrows turn by its own length. It opens with today — the one who uses it begins with `from`
 * and `to` of today — and «Reset» of the calendar brings today back (customer's decision of
 * 31.12.2026). The date stands in a place of one width, so what follows it does not jump. */
export function SpanControl({
  from,
  to,
  today,
  onDates,
}: {
  from: string;
  to: string;
  today: string;
  onDates: (from: string, to: string) => void;
}) {
  const { t, i18n } = useTranslation();
  // The span pressed; none — a period of its own. A dashboard opens with today (customer's
  // decision of 31.12.2026): «Day» is pressed.
  const [span, setSpan] = useState<Span | null>("day");
  const [day, setDay] = useState(today);
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setPicking(false), []);
  useDismiss(picking, close, picker);
  const last = to || from;
  const show = (s: Span, d: string) => {
    setSpan(s);
    setDay(d);
    onDates(...daysOf(s, d));
  };
  const shift = (direction: number) => {
    if (span === null) {
      const step = utc(last) - utc(from) + DAY;
      onDates(iso(utc(from) + direction * step), iso(utc(last) + direction * step));
    } else if (span === "month") {
      const at = new Date(utc(day));
      show(span, iso(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + direction, 1)));
    } else {
      show(span, iso(utc(day) + direction * (span === "week" ? 7 : 1) * DAY));
    }
  };
  const dayText = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(utc(value));
  const monthText = (value: string) => {
    const named = new Intl.DateTimeFormat(i18n.language, { month: "long", timeZone: "UTC" }).format(utc(value));
    return `${named.charAt(0).toUpperCase()}${named.slice(1)} ${value.slice(0, 4)}`;
  };
  const words = !from ? "" : span === "month" ? monthText(day) : last !== from ? `${dayText(from)} – ${dayText(last)}` : dayText(from);
  return (
    <div className="schedule-bar span-control">
      <div className="segmented" role="group" aria-label={t("schedule.span")}>
        {SPANS.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={from !== "" && span === s}
            // The pressed span pressed again: back to today.
            onClick={() => show(s, from !== "" && span !== s && span !== null ? day : today)}
          >
            {t(`schedule.span_${s}`)}
          </button>
        ))}
      </div>
      <div className="schedule-slot">
      <div className="actions schedule-nav">
        {from ? (
          <button type="button" className="secondary" aria-label={t("schedule.back")} onClick={() => shift(-1)}>
            ←
          </button>
        ) : null}
        <div className="schedule-picker" ref={picker}>
          <button
            type="button"
            className="secondary schedule-date"
            aria-label={t("schedule.go_to")}
            aria-expanded={picking}
            data-from={from}
            data-to={from ? last : ""}
            onClick={() => setPicking(!picking)}
          >
            <Icon name="calendar" size={18} /> {words}
          </button>
          {picking ? (
            <div className="popup schedule-pop" role="dialog" aria-label={t("schedule.go_to")}>
              <Calendar
                from={from || today}
                to={from && span === null ? last : ""}
                today={today}
                // «Reset» brings today back.
                onReset={() => {
                  show("day", today);
                  close();
                }}
                onOk={(a, b) => {
                  if (a === b) show(span ?? "day", a);
                  else {
                    setSpan(null);
                    onDates(a, b);
                  }
                  close();
                }}
              />
            </div>
          ) : null}
        </div>
        {from ? (
          <button type="button" className="secondary" aria-label={t("schedule.forward")} onClick={() => shift(1)}>
            →
          </button>
        ) : null}
      </div>
      </div>
    </div>
  );
}
