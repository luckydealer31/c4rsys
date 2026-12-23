import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ContextType, Location, Schedule } from "../api/types";
import { Calendar } from "./Calendar";
import { Icon } from "./icons";
import { POP_HEIGHT, POP_WIDTH, dayFormat, readDay, useWholePop } from "./PeriodControl";
import { useDismiss } from "./useDismiss";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** When the schedule opens on a date («2026-11-25»): the exception of the date or the day of the
 * week (§ 4.2.3); null — closed that day. */
export function openingOn(schedule: Schedule, date: string): string | null {
  const exception = schedule.exceptions.find((item) => item.date === date);
  const day = DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? "mon";
  const intervals = exception ? exception.intervals : (schedule.weekly[day] ?? []);
  return intervals.length ? (intervals.map((item) => item.from).sort()[0] ?? null) : null;
}

/** The earliest opening of a direction among the locations on a date; 00:00 when there is none
 * (customer's decision of 20.11.2026: a calendar begins a day with the working time). */
export function openingTime(locations: Location[], type: ContextType, date: string): string {
  const times = locations
    .map((location) => {
      const context = location.contexts.find((item) => item.type === type);
      return context ? openingOn(context.schedule.own ?? location.schedule, date) : null;
    })
    .filter((time): time is string => Boolean(time))
    .sort();
  return (times[0] ?? "00:00").slice(0, 5);
}

const two = (value: number) => String(value).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, i) => two(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => two(i));

/** A typed time read into «09:30»: «9:30», «9.30» or «0930». When the typing is over (`done`)
 * «930» and the hour alone — «9», «14» — are a time too. Not a time — null. */
export function readTime(text: string, done = false): string | null {
  const value = text.trim();
  const parts =
    /^(\d{1,2})[:.](\d{2})$/.exec(value) ?? /^(\d{2})(\d{2})$/.exec(value) ?? (done ? (/^(\d)(\d{2})$/.exec(value) ?? /^(\d{1,2})()$/.exec(value)) : null);
  if (!parts) return null;
  const [hour, minute] = [Number(parts[1]), Number(parts[2] || "0")];
  return hour < 24 && minute < 60 ? `${two(hour)}:${two(minute)}` : null;
}

/** A date with its time (customer's decision of 23.12.2026: the field of the browser looked
 * unlike ours — every date with a time is chosen in our calendar, where the time is set too).
 * The day and the time may be typed, each in its own part of the field, or chosen: the button
 * opens the calendar with the hours and the minutes under it. The value is that of a
 * datetime-local field («2026-11-25T09:00»); empty until both the day and the time are there,
 * as it was with the field of the browser. A day chosen while there is no time takes the time
 * `opening` gives for it, when it is given. */
export function MomentField({
  value,
  onChange,
  opening,
  label,
  max,
  today,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  opening?: (date: string) => string;
  /** The name of the field for a screen reader, when no label stands around it. */
  label?: string;
  /** The latest moment that may be set: a later one is marked. */
  max?: string;
  /** The day marked as today; the day of the browser when not given. */
  today?: string;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [toLeft, setToLeft] = useState(false);
  const [toTop, setToTop] = useState(false);
  // A day without a time, or a time without a day: kept here while the value is empty. `over`
  // is the value it was typed over — a form that does not take an empty moment keeps that one.
  const [half, setHalf] = useState<{ date: string; time: string; over: string } | null>(null);
  // What is being typed, until it is a whole day or a whole time.
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [typedTime, setTypedTime] = useState<string | null>(null);
  // The time set in the open calendar.
  const [clock, setClock] = useState({ hour: "", minute: "" });
  const root = useRef<HTMLDivElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);

  const whole = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value);
  const kept = half && (value === "" || value === half.over) ? half : null;
  const date = kept ? kept.date : whole ? value.slice(0, 10) : "";
  const time = kept ? kept.time : whole ? value.slice(11, 16) : "";
  const set = (day: string, at: string) => {
    if (day && at) {
      setHalf(null);
      onChange(`${day}T${at}`);
    } else {
      setHalf(day || at ? { date: day, time: at, over: value } : null);
      if (value) onChange("");
    }
  };

  const pop = useWholePop(root, open);
  const now = new Date();
  const current = today ?? new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  const toggle = () => {
    const box = root.current?.getBoundingClientRect();
    if (!open && box) {
      const height = POP_HEIGHT + 48;
      setToLeft(box.left + POP_WIDTH > window.innerWidth - 8 && box.right - POP_WIDTH >= 8);
      setToTop(box.bottom + height > window.innerHeight - 8 && box.top - height >= 8);
      const [hour = "", minute = ""] = time.split(":");
      setClock({ hour, minute });
    }
    setOpen(!open);
  };
  const { format } = dayFormat(i18n.language);
  const stamp = date ? new Date(`${date}T00:00:00Z`).getTime() : Number.NaN;
  const shown = Number.isNaN(stamp) ? "" : format.format(stamp);
  const sample = format.format(Date.UTC(2026, 11, 31)).replace(/\d/g, "_");
  const late = Boolean(max && date && time && `${date}T${time}` > max.slice(0, 16));
  const name = label ? `${label}: ` : "";
  return (
    <div className={`date-field with-time${disabled ? " disabled" : ""}${late ? " invalid" : ""}`} ref={root} data-value={date && time ? `${date}T${time}` : ""}>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        disabled={disabled}
        // The field is as wide as its place, not as the browser makes a field of text.
        size={10}
        aria-label={label}
        aria-invalid={late || undefined}
        placeholder={sample}
        value={typedDay ?? shown}
        onChange={(e) => {
          const text = e.target.value;
          // A whole moment put into the field at once: «2026-11-25T09:00», «25.11.2026 09:00».
          const [first = "", second = ""] = text.trim().split(/[T\s]+/);
          const both = second ? [readDay(first, i18n.language), readTime(second, true)] : [];
          const day = readDay(text, i18n.language);
          setTypedDay(null);
          if (both[0] && both[1]) set(both[0], both[1]);
          else if (day) set(day, time || opening?.(day) || "");
          else if (text.trim() === "") set("", time);
          else setTypedDay(text);
        }}
        onBlur={() => setTypedDay(null)}
      />
      <input
        type="text"
        inputMode="numeric"
        autoComplete="off"
        className="time-part"
        size={5}
        ref={timeInput}
        disabled={disabled}
        aria-label={`${name}${t("moment.time")}`}
        aria-invalid={late || undefined}
        placeholder="__:__"
        value={typedTime ?? time}
        onChange={(e) => {
          const text = e.target.value;
          const at = readTime(text);
          setTypedTime(null);
          if (at) set(date, at);
          else if (text.trim() === "") set(date, "");
          else setTypedTime(text);
        }}
        onBlur={() => {
          const at = typedTime === null ? null : readTime(typedTime, true);
          if (at) set(date, at);
          setTypedTime(null);
        }}
      />
      <button type="button" className="date-field-button" aria-label={t("moment.choose")} aria-expanded={open} disabled={disabled} onClick={toggle}>
        <Icon name="calendar" size={18} />
      </button>
      {open ? (
        // A press on the free place of the calendar is not a press on the field around it.
        <div
          ref={pop}
          className={`popup period-pop${toLeft ? "" : " to-right"}${toTop ? " to-top" : ""}`}
          role="dialog"
          aria-label={t("moment.choose")}
          onClick={(e) => e.preventDefault()}
        >
          <Calendar
            single
            from={date || current}
            to={date || current}
            today={current}
            extra={
              <div className="calendar-time" role="group" aria-label={t("moment.at")}>
                <span className="muted small">{t("moment.at")}</span>
                <select aria-label={t("moment.hours")} value={clock.hour} onChange={(e) => setClock({ hour: e.target.value, minute: e.target.value ? clock.minute || "00" : "" })}>
                  <option value="" />
                  {HOURS.map((hour) => (
                    <option key={hour}>{hour}</option>
                  ))}
                </select>
                <span aria-hidden="true">:</span>
                <select aria-label={t("moment.minutes")} value={clock.minute} onChange={(e) => setClock({ ...clock, minute: e.target.value })}>
                  <option value="" />
                  {MINUTES.map((minute) => (
                    <option key={minute}>{minute}</option>
                  ))}
                </select>
              </div>
            }
            onOk={(day) => {
              const at = clock.hour && clock.minute ? `${clock.hour}:${clock.minute}` : opening?.(day) || "";
              setTypedDay(null);
              setTypedTime(null);
              set(day, at);
              close();
              // Without a time the moment is not whole yet: the time is asked for next.
              if (!at) timeInput.current?.focus();
            }}
            onReset={() => {
              setTypedDay(null);
              setTypedTime(null);
              set("", "");
              close();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
