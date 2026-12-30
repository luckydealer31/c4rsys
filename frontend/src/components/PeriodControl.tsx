import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Calendar } from "./Calendar";
import { Icon } from "./icons";
import { useDismiss } from "./useDismiss";

const DAY = 86_400_000;
/** The width of the window of the calendar, as the styles set it. */
export const POP_WIDTH = 330;
/** The height of that window with a month of six weeks, with room to spare. */
export const POP_HEIGHT = 400;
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
 * takes the dates away. A chosen date or period is shown beside the calendar with the arrows
 * that turn it by its own length: a day by a day, a period of a week by a week (customer's
 * decision of 30.12.2026, in place of the one of 13.12.2026). `from` and `to` are days
 * («2026-11-20»); empty — all. */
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
  const chosen = from !== "";
  // The arrows turn the chosen days by their own length: a day by a day, a week by a week
  // (customer's decision of 30.12.2026, in place of the one of 13.12.2026).
  const step = chosen ? utc(last) - utc(from) + DAY : DAY;
  const turn = (direction: number) => onDates(iso(utc(from) + direction * step), iso(utc(last) + direction * step));
  const pick = (a: string, b: string) => {
    onDates(a, b);
    close();
  };
  return (
    <div className={`period-control${from ? "" : " empty"}`} ref={root} role="group" aria-label={t("period.title")}>
      {chosen ? (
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
      {chosen ? (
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

/** How a day is written in the language: the order of its parts, the sign between them and
 * the shift of the year (the Buddhist year of the Thai calendar). */
export function dayFormat(language: string) {
  const format = new Intl.DateTimeFormat(language, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
  const parts = format.formatToParts(Date.UTC(2001, 1, 3));
  const order = parts.filter((x) => x.type === "day" || x.type === "month" || x.type === "year").map((x) => x.type);
  const shift = Number(parts.find((x) => x.type === "year")?.value ?? 2001) - 2001;
  return { format, order, shift };
}

/** A typed day read into «2026-11-20»: written as the language writes it, with any sign
 * between the parts, or as «2026-11-20» itself. Not a day — null. */
export function readDay(text: string, language: string): string | null {
  const value = text.trim();
  let year: number, month: number, day: number;
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) [year, month, day] = [Number(plain[1]), Number(plain[2]), Number(plain[3])];
  else {
    const numbers = value.split(/\D+/).filter(Boolean);
    const { order, shift } = dayFormat(language);
    if (numbers.length !== 3 || order.length !== 3) return null;
    const at = (type: string) => numbers[order.indexOf(type as (typeof order)[number])] ?? "";
    if (at("year").length !== 4) return null;
    [year, month, day] = [Number(at("year")) - shift, Number(at("month")), Number(at("day"))];
  }
  const moment = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || moment.getUTCFullYear() !== year || moment.getUTCMonth() !== month - 1 || moment.getUTCDate() !== day) return null;
  return moment.toISOString().slice(0, 10);
}

/** One date of a form (customer's decisions of 23.12.2026: the calendar of the browser looked
 * unlike ours — every date of the system is chosen in our calendar, with its moving icon). The
 * day may be typed, as the language writes it, or chosen: the button opens the calendar, «OK»
 * sets the day, «Reset» takes it away unless the day is `required`. `value` is a day
 * («2026-11-20») or empty. */
/** In a window the calendar of a field would be cut by the scrolled body of the window
 * (customer's remark of 23.12.2026): there it is laid over the page itself — beside its field,
 * whole, inside the screen — and follows the field when the window is scrolled. */
export function useWholePop(root: RefObject<HTMLElement | null>, open: boolean) {
  const pop = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = pop.current;
    const field = root.current;
    if (!open || !el || !field || !field.closest(".modal-body")) return;
    // The calendar is put anew on every frame while it is open (customer's remark of
    // 29.12.2026: it stood under the field, cut by the screen): the window may grow or be
    // scrolled, the calendar may get its height later, and none of that is an event to wait for.
    let last = "";
    let frame = 0;
    const place = () => {
      const box = field.getBoundingClientRect();
      const [width, height] = [el.offsetWidth, el.offsetHeight];
      const screen = Math.min(window.innerHeight, document.documentElement.clientHeight || window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
      const left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8));
      const under = box.bottom + 6;
      const over = box.top - 6 - height;
      const top = under + height <= screen - 8 ? under : over >= 8 ? over : Math.max(8, screen - height - 8);
      const next = `${Math.round(left)}:${Math.round(top)}`;
      if (next !== last) {
        last = next;
        Object.assign(el.style, { position: "fixed", left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, right: "auto", bottom: "auto" });
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [open, root]);
  return pop;
}

export function DateField({
  value,
  onChange,
  today,
  label,
  required = false,
  autoFocus = false,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  /** The day marked as today; the day of the browser when not given. */
  today?: string;
  /** The name of the field for a screen reader, when no label stands around it. */
  label?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [toLeft, setToLeft] = useState(false);
  // Where there is no room under the field, the calendar opens over it.
  const [toTop, setToTop] = useState(false);
  // What is being typed, until it is a whole day.
  const [typed, setTyped] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const pop = useWholePop(root, open);
  const now = new Date();
  const current = today ?? iso(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const toggle = () => {
    const box = root.current?.getBoundingClientRect();
    if (!open && box) {
      setToLeft(box.left + POP_WIDTH > window.innerWidth - 8 && box.right - POP_WIDTH >= 8);
      setToTop(box.bottom + POP_HEIGHT > window.innerHeight - 8 && box.top - POP_HEIGHT >= 8);
    }
    setOpen(!open);
  };
  const { format } = dayFormat(i18n.language);
  const shown = value && !Number.isNaN(utc(value)) ? format.format(utc(value)) : "";
  const sample = format.format(Date.UTC(2026, 11, 31)).replace(/\d/g, "_");
  return (
    <div className={`date-field${disabled ? " disabled" : ""}`} ref={root} data-value={value}>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        disabled={disabled}
        aria-label={label}
        placeholder={sample}
        value={typed ?? shown}
        onChange={(e) => {
          const text = e.target.value;
          const day = readDay(text, i18n.language);
          if (day) {
            setTyped(null);
            onChange(day);
          } else if (text.trim() === "" && !required) {
            setTyped(null);
            onChange("");
          } else setTyped(text);
        }}
        onBlur={() => setTyped(null)}
      />
      <button type="button" className="date-field-button" aria-label={t("period.choose")} aria-expanded={open} disabled={disabled} onClick={toggle}>
        <Icon name="calendar" size={18} />
      </button>
      {open ? (
        // A press on the free place of the calendar is not a press on the field around it.
        <div
          ref={pop}
          className={`popup period-pop${toLeft ? "" : " to-right"}${toTop ? " to-top" : ""}`}
          role="dialog"
          aria-label={t("period.choose")}
          onClick={(e) => e.preventDefault()}
        >
          <Calendar
            single
            from={value || current}
            to={value || current}
            today={current}
            onOk={(day) => {
              setTyped(null);
              onChange(day);
              close();
            }}
            onReset={
              required
                ? undefined
                : () => {
                    setTyped(null);
                    onChange("");
                    close();
                  }
            }
          />
        </div>
      ) : null}
    </div>
  );
}
