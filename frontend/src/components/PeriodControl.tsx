import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Calendar } from "./Calendar";
import { Icon } from "./icons";
import { useDismiss } from "./useDismiss";

const DAY = 86_400_000;
/** The width of the window of the calendar, as the styles set it. */
const POP_WIDTH = 330;
/** The height of that window with a month of six weeks, with room to spare. */
const POP_HEIGHT = 400;
const utc = (date: string) => new Date(`${date}T00:00:00Z`).getTime();
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The days chosen for a list, remembered in the browser under `key` (customer's decision of
 * 20.11.2026: the next visit begins with the last choice). */
export function useStoredDates(key: string): [string, string, (from: string, to: string) => void] {
  const read = (): [string, string] => {
    try {
      const [from = "", to = ""] = (window.localStorage.getItem(key) ?? "").split("|");
      return /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to || from) ? [from, to || from] : ["", ""];
    } catch {
      return ["", ""];
    }
  };
  const [dates, setDates] = useState<[string, string]>(read);
  const set = (from: string, to: string) => {
    setDates([from, to]);
    try {
      if (from) window.localStorage.setItem(key, `${from}|${to}`);
      else window.localStorage.removeItem(key);
    } catch {
      // Without the storage the choice lives till the page is left.
    }
  };
  return [dates[0], dates[1], set];
}

/** The days of a list in one compact control of the filter line (customer's decisions of
 * 20.11.2026). With no date it is the calendar alone and the list shows everything. The calendar
 * opens our calendar with today chosen: «OK» is today, another date or a period of any length
 * may be pressed, a click outside the window leaves things as they are and the small «Reset»
 * takes the dates away. A chosen date or period is shown beside the calendar. One day has arrows
 * that turn it day by day; a period has none — it is only shown (customer's decision of
 * 13.12.2026, in place of the one of 20.11.2026). `from` and `to` are days («2026-11-20»);
 * empty — all. */
export function PeriodControl({
  from,
  to,
  onDates,
  today,
}: {
  from: string;
  to: string;
  onDates: (from: string, to: string) => void;
  today: string;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  // The window of the calendar opens to the left of the control; where there is no room for it
  // there — the control stands at the left edge — it opens to the right, so that it never goes
  // over the edge of the screen (customer's remark of 22.12.2026).
  const [toRight, setToRight] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = () => {
    const box = root.current?.getBoundingClientRect();
    if (!open && box) setToRight(box.right - POP_WIDTH < 8 && box.left + POP_WIDTH <= window.innerWidth - 8);
    setOpen(!open);
  };
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const last = to || from;
  const short = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(utc(value));
  const dates = from ? (last !== from ? `${short(from)} – ${short(last)}` : short(from)) : "";
  const oneDay = from !== "" && last === from;
  const turn = (direction: number) => onDates(iso(utc(from) + direction * DAY), iso(utc(from) + direction * DAY));
  const pick = (a: string, b: string) => {
    onDates(a, b);
    close();
  };
  return (
    <div className={`period-control${from ? "" : " empty"}`} ref={root} role="group" aria-label={t("period.title")}>
      {oneDay ? (
        <button type="button" aria-label={t("period.back")} onClick={() => turn(-1)}>
          ←
        </button>
      ) : null}
      <button
        type="button"
        className="period-calendar"
        aria-label={t("period.choose")}
        aria-expanded={open}
        data-from={from}
        data-to={from ? last : ""}
        data-tip={open || from ? undefined : t("period.choose")}
        onClick={toggle}
      >
        <Icon name="calendar" size={18} />
        {dates ? <span>{dates}</span> : null}
      </button>
      {oneDay ? (
        <button type="button" aria-label={t("period.forward")} onClick={() => turn(1)}>
          →
        </button>
      ) : null}
      {open ? (
        <div className={`popup period-pop${toRight ? " to-right" : ""}`} role="dialog" aria-label={t("period.choose")}>
          {/* The calendar offers today whatever is chosen now: «OK» is today at once. */}
          <Calendar from={today} to={today} today={today} onOk={pick} onReset={() => pick("", "")} />
        </div>
      ) : null}
    </div>
  );
}

/** One date of a form, chosen in our calendar (customer's remark of 23.12.2026: the calendar of
 * the browser looked unlike the one of the lists). The field shows the date and the calendar of
 * the common look with its moving icon; a press opens the calendar, «OK» sets the day. `value`
 * is a day («2026-11-20»). */
export function DateField({
  value,
  onChange,
  today,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  today: string;
  label: string;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [toLeft, setToLeft] = useState(false);
  // Where there is no room under the field, the calendar opens over it.
  const [toTop, setToTop] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const toggle = () => {
    const box = root.current?.getBoundingClientRect();
    if (!open && box) {
      setToLeft(box.left + POP_WIDTH > window.innerWidth - 8 && box.right - POP_WIDTH >= 8);
      setToTop(box.bottom + POP_HEIGHT > window.innerHeight - 8 && box.top - POP_HEIGHT >= 8);
    }
    setOpen(!open);
  };
  const shown = value
    ? new Intl.DateTimeFormat(i18n.language, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(utc(value))
    : "";
  return (
    <div className="date-field" ref={root}>
      <button type="button" className="date-field-button" aria-label={label} aria-expanded={open} data-value={value} onClick={toggle}>
        <span>{shown}</span>
        <Icon name="calendar" size={18} />
      </button>
      {open ? (
        // A press on the free place of the calendar is not a press on the field around it.
        <div
          className={`popup period-pop${toLeft ? "" : " to-right"}${toTop ? " to-top" : ""}`}
          role="dialog"
          aria-label={t("period.choose")}
          onClick={(e) => e.preventDefault()}
        >
          <Calendar
            single
            from={value || today}
            to={value || today}
            today={today}
            onOk={(day) => {
              onChange(day);
              close();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
