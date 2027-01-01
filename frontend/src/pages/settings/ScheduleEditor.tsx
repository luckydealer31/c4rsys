import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Location, ScheduleConflict, ScheduleInterval } from "../../api/types";
import { IconButton, Info } from "../../components/ui";
import { inOrder } from "../../contexts";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { DateField } from "../../components/PeriodControl";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** A day as it is written in the window of a location (customer's remarks of 01.01.2027): the
 * hours of work and the breaks inside them; `null` — a day off. The server keeps the same as
 * the intervals the place is open in. */
export type Day = { from: string; to: string; breaks: ScheduleInterval[] } | null;
export type WeekDraft = Record<string, Day>;
/** What is being changed in the window: the week of every application of the location and the
 * special days, which are common to them. */
export type HoursDraft = { weeks: Record<string, WeekDraft>; dates: { date: string; day: Day }[] };

export function dayOf(intervals: ScheduleInterval[]): Day {
  const sorted = [...intervals].sort((a, b) => a.from.localeCompare(b.from));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return null;
  return {
    from: first.from,
    to: last.to,
    breaks: sorted.slice(1).map((next, i) => ({ from: sorted[i]?.to ?? next.from, to: next.from })),
  };
}

export function intervalsOf(day: Day): ScheduleInterval[] {
  if (!day) return [];
  const breaks = [...day.breaks].sort((a, b) => a.from.localeCompare(b.from));
  const open: ScheduleInterval[] = [];
  let from = day.from;
  for (const pause of breaks) {
    open.push({ from, to: pause.from });
    from = pause.to;
  }
  open.push({ from, to: day.to });
  return open;
}

export const weekDraft = (weekly: Record<string, ScheduleInterval[]> | undefined): WeekDraft =>
  Object.fromEntries(DAYS.map((d) => [d, dayOf(weekly?.[d] ?? [])]));

export const weekOf = (week: WeekDraft): Record<string, ScheduleInterval[]> =>
  Object.fromEntries(DAYS.map((d) => [d, intervalsOf(week[d] ?? null)]));

export const hoursDraft = (location: Location): HoursDraft => ({
  weeks: Object.fromEntries(location.contexts.map((c) => [c.id, weekDraft(c.schedule.own?.weekly)])),
  dates: location.schedule.exceptions.map((e) => ({ date: e.date, day: dayOf(e.intervals) })),
});

type T = (key: string) => string;

/** A day in a few words: «09:00–18:00, перерыв 13:00–14:00», «круглосуточно», «выходной». */
export function dayText(day: Day, t: T): string {
  if (!day) return t("locations.hours_closed");
  const always = day.from === "00:00" && day.to === "24:00" && !day.breaks.length;
  const hours = always ? t("locations.hours_always") : `${day.from}–${day.to}`;
  if (!day.breaks.length) return hours;
  return `${hours}, ${t("locations.hours_break")} ${day.breaks.map((x) => `${x.from}–${x.to}`).join(", ")}`;
}

/** A week in a line: the days that work alike stand together — «Пн–Пт 09:00–18:00 · Сб–Вс
 * выходной»; a week of like days — «Ежедневно 09:00–18:00» or «круглосуточно». */
export function weekSummary(week: WeekDraft, t: T): string {
  const texts = DAYS.map((d) => dayText(week[d] ?? null, t));
  const first = texts[0] ?? "";
  if (texts.every((text) => text === first)) {
    const plain = first === t("locations.hours_always") || first === t("locations.hours_closed");
    return plain ? first : `${t("locations.hours_daily")} ${first}`;
  }
  const parts: string[] = [];
  let start = 0;
  texts.forEach((text, i) => {
    if (texts[i + 1] === text) return;
    const name = start === i ? t(`tasks.weekday_${i + 1}`) : `${t(`tasks.weekday_${start + 1}`)}–${t(`tasks.weekday_${i + 1}`)}`;
    parts.push(`${name} ${text}`);
    start = i + 1;
  });
  return parts.join(" · ");
}

const minutes = (text: string) => {
  const [h, m] = text.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? (h as number) * 60 + (m as number) : NaN;
};
const clock = (value: number) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;

/** A break that is added: an hour from 13:00 where the day has it free, otherwise an hour (or
 * what there is) in the middle of the last stretch of work. */
function newBreak(day: NonNullable<Day>): ScheduleInterval {
  const open = intervalsOf(day).map((x) => [minutes(x.from), minutes(x.to)] as const);
  if (open.some(([a, b]) => a < 13 * 60 && b > 14 * 60)) return { from: "13:00", to: "14:00" };
  const [a, b] = open[open.length - 1] ?? [NaN, NaN];
  if (!Number.isFinite(a) || !Number.isFinite(b) || b - a < 30) return { from: day.to, to: day.to };
  const length = Math.min(60, Math.floor((b - a) / 3 / 15) * 15 || 15);
  const from = Math.round((a + (b - a - length) / 2) / 15) * 15;
  return { from: clock(from), to: clock(from + length) };
}

/** HH:MM; «24:00» is the end of a day, so a plain field of text. */
function Time({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <input className="hours-time" aria-label={label} value={value} inputMode="numeric" onChange={(e) => onChange(e.target.value)} />;
}

function DayRow({
  name,
  day,
  editable,
  onChange,
  end,
}: {
  name: string;
  day: Day;
  editable: boolean;
  onChange: (day: Day) => void;
  end?: ReactNode;
}) {
  const { t } = useTranslation();
  if (!editable)
    return (
      <div className="hours-day">
        <span className="hours-day-name">{name}</span>
        <span>{dayText(day, t)}</span>
      </div>
    );
  return (
    <div className="hours-day">
      <span className="hours-day-name">{name}</span>
      {day ? (
        <>
          <Time label={`${name} ${t("locations.hours_from")}`} value={day.from} onChange={(from) => onChange({ ...day, from })} />
          <span aria-hidden="true">–</span>
          <Time label={`${name} ${t("locations.hours_to")}`} value={day.to} onChange={(to) => onChange({ ...day, to })} />
          {day.breaks.map((pause, i) => {
            const set = (change: Partial<ScheduleInterval>) =>
              onChange({ ...day, breaks: day.breaks.map((x, j) => (j === i ? { ...x, ...change } : x)) });
            const which = `${name} ${t("locations.hours_break")}${day.breaks.length > 1 ? ` ${i + 1}` : ""}`;
            return (
              <span className="hours-break" key={i}>
                {t("locations.hours_break")}
                <Time label={`${which} ${t("locations.hours_from")}`} value={pause.from} onChange={(from) => set({ from })} />
                <span aria-hidden="true">–</span>
                <Time label={`${which} ${t("locations.hours_to")}`} value={pause.to} onChange={(to) => set({ to })} />
                <IconButton
                  icon="trash"
                  label={`${t("locations.hours_remove_break")}: ${which}`}
                  onClick={() => onChange({ ...day, breaks: day.breaks.filter((_, j) => j !== i) })}
                />
              </span>
            );
          })}
          <button type="button" className="secondary small-button" onClick={() => onChange({ ...day, breaks: [...day.breaks, newBreak(day)] })}>
            {t("locations.hours_add_break")}
          </button>
          <button type="button" className="link hours-off" onClick={() => onChange(null)}>
            {t("locations.hours_make_closed")}
          </button>
        </>
      ) : (
        <>
          <span className="muted">{t("locations.hours_closed")}</span>
          <button type="button" className="secondary small-button" onClick={() => onChange({ from: "09:00", to: "18:00", breaks: [] })}>
            {t("locations.hours_make_open")}
          </button>
        </>
      )}
      {end}
    </div>
  );
}

const shownDate = (date: string) => date.split("-").reverse().join(".");

/** The hours of a location (customer's decisions of 01.01.2027): the location has none of its
 * own — every application in it has its week, a line that opens in its place into the days;
 * the holidays and special days are common to the applications. Nothing is saved here: the
 * window of the location saves it all with its one button. */
export function HoursEditor({
  location,
  draft,
  onChange,
  editable,
}: {
  location: Location;
  draft: HoursDraft;
  onChange: (draft: HoursDraft) => void;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const apps = inOrder(location.contexts.filter((c) => c.state === "enabled"));
  const weekOfApp = (id: string) => draft.weeks[id] ?? weekDraft(location.contexts.find((c) => c.id === id)?.schedule.own?.weekly);
  const setWeek = (id: string, week: WeekDraft) => onChange({ ...draft, weeks: { ...draft.weeks, [id]: week } });
  return (
    <div className="hours">
      <h3 className="hours-title">
        {t("locations.schedule_title")}
        <Info text={t("locations.schedule_hint")} />
      </h3>
      {apps.length === 0 ? <p className="muted small">{t("locations.hours_no_apps")}</p> : null}
      {apps.map((app) => {
        const week = weekOfApp(app.id);
        const shown = open.includes(app.id);
        const others = apps.filter((x) => x.id !== app.id);
        return (
          <div className="hours-app" key={app.id} data-testid={`hours-${app.type}`}>
            <button
              type="button"
              className="hours-row"
              aria-expanded={shown}
              onClick={() => setOpen(shown ? open.filter((x) => x !== app.id) : [...open, app.id])}
            >
              <span className="hours-mark" aria-hidden="true">
                {shown ? "▾" : "▸"}
              </span>
              <span className="hours-name">{t(`contexts.${app.type}`)}</span>
              <span className="hours-summary">{weekSummary(week, t)}</span>
            </button>
            {shown ? (
              <div className="hours-days">
                {DAYS.map((d, i) => (
                  <DayRow
                    key={d}
                    name={t(`tasks.weekday_${i + 1}`)}
                    day={week[d] ?? null}
                    editable={editable}
                    onChange={(day) => setWeek(app.id, { ...week, [d]: day })}
                  />
                ))}
                {editable && others.length ? (
                  // The week of another application of the location, taken as it is.
                  <select
                    className="hours-like"
                    aria-label={`${t("locations.hours_like")} ${t(`contexts.${app.type}`)}`}
                    value=""
                    onChange={(e) => {
                      if (e.target.value) setWeek(app.id, { ...weekOfApp(e.target.value) });
                    }}
                  >
                    <option value="">{t("locations.hours_like")}</option>
                    {others.map((x) => (
                      <option key={x.id} value={x.id}>
                        {t(`contexts.${x.type}`)}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {editable || draft.dates.length ? (
        <div className="hours-dates">
          <h3 className="hours-title">
            {t("locations.hours_dates")}
            <Info text={t("locations.hours_dates_hint")} />
          </h3>
          {draft.dates.map((item, i) => (
            <DayRow
              key={item.date}
              name={shownDate(item.date)}
              day={item.day}
              editable={editable}
              onChange={(day) => onChange({ ...draft, dates: draft.dates.map((x, j) => (j === i ? { ...x, day } : x)) })}
              end={
                editable ? (
                  <IconButton
                    icon="trash"
                    label={`${t("locations.hours_remove_date")}: ${shownDate(item.date)}`}
                    onClick={() => onChange({ ...draft, dates: draft.dates.filter((_, j) => j !== i) })}
                  />
                ) : null
              }
            />
          ))}
          {editable ? (
            <div className="hours-add-date">
              <DateField label={t("locations.schedule_exception_date")} value={date} onChange={(day) => setDate(day)} />
              <button
                type="button"
                className="secondary small-button"
                disabled={!date || draft.dates.some((x) => x.date === date)}
                onClick={() => {
                  const dates = [...draft.dates, { date, day: null }].sort((a, b) => a.date.localeCompare(b.date));
                  onChange({ ...draft, dates });
                  setDate("");
                }}
              >
                {t("locations.hours_add_date")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** § 22.1.6: the future operations that fall outside the hours just saved. */
export function Conflicts({ conflicts, timeZone }: { conflicts: ScheduleConflict[]; timeZone: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  if (conflicts.length === 0) return null;
  return (
    <div className="alert warn" role="status">
      <strong>{t("locations.schedule_conflicts")}</strong>
      <ul>
        {conflicts.map((c) => (
          <li key={`${c.object_id}-${c.role}`}>
            <Link
              to={companyPath(
                company,
                c.object_type === "rental" ? `/rentals/${c.object_id}` : `/service/operations/${c.object_id}`,
              )}
            >
              {t(`locations.conflict_${c.object_type}`, { number: c.number })}
            </Link>{" "}
            — {t(`locations.conflict_role_${c.role}`)}, {formatMoment(c.at, timeZone, i18n.language)}
          </li>
        ))}
      </ul>
    </div>
  );
}
