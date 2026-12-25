import { useQueryClient } from "@tanstack/react-query";
import {
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";

import { useApi } from "../../api/queries";
import type { Appointment, Location, PostRecord, ServiceOperation, ServicePost } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Calendar } from "../../components/Calendar";
import { MomentField } from "../../components/MomentField";
import { Icon } from "../../components/icons";
import { useCardsInWindow } from "../../components/kept";
import { Card, ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { useDismiss } from "../../components/useDismiss";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { companyToday, formatMoment, fromLocalInput, toLocalInput } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { type BoardFacts, useBoardFacts } from "./OperationBoard";
import { NewOperationWindow } from "./NewOperation";
import { PostSelect } from "./OperationPage";
import { OPERATION_KEYS, serviceLocations, useServicePosts, zoneOf } from "./hooks";
import {
  addDays,
  axisOf,
  clock,
  closedHours,
  DAY_MINUTES,
  linesOf,
  minutesOf,
  movedTo,
  openHours,
  periodOf,
  snap,
  spanOn,
  weekOf,
} from "./appointments";

/** Where a dragged record would stand. */
type Target = { postId: string; day: string; minute: number };
/** A record in its window: as it is, or with the time and the post it was dragged to. */
type Opened = { record: Appointment & Partial<PostRecord>; location: Location; to?: { start: string; end: string; postId: string } };

const STATES = ["planned", "accepted", "in_progress", "works_done"] as const;
/** The height of one line of records; a line is as high as a finger needs. */
const LINE = 48;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The plan is changed until the service starts (§ 16.2.6). */
const changeable = (record: Appointment) => record.state === "planned" || record.state === "accepted";

/** The schedule of the posts (customer's decision of 25.12.2026): which vehicle stands or is to
 * stand on which post and when, a day by the hours or a week by the days. Each service location
 * has a schedule of its own, by its own clock (§ 4.2.1), with its general zone under the posts. */
export function PostSchedule({ q }: { q: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const locations = useLocations();
  const places = serviceLocations(locations.data?.locations);
  // The day and the span stand in the address: «Back» from an operation returns to them.
  const [params, setParams] = useSearchParams();
  const today = companyToday(company.timezone);
  const asked = params.get("day") ?? "";
  const day = DATE.test(asked) ? asked : today;
  const span = params.get("span") === "week" ? "week" : "day";
  const show = (next: { day?: string; span?: string }) =>
    setParams({ tab: "zones", day, span, ...next }, { replace: true });
  const days = span === "week" ? weekOf(day) : [day];

  const period = periodOf(
    days,
    places.map((l) => zoneOf(l, company)),
  );
  const query = `from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`;
  const schedule = useApi<{ records: PostRecord[]; without_time: Appointment[] }>(
    ["service-schedule", company.public_id, query],
    `/c/${company.public_id}/service/schedule?${query}`,
    places.length > 0,
    true,
  );
  // The line of the present moment moves, and with it what a late work has come to.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
      if (!document.hidden) void queryClient.invalidateQueries({ queryKey: ["service-schedule"] });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [queryClient]);

  const facts = useBoardFacts(true);
  const posts = useServicePosts();
  const [opened, setOpened] = useState<Opened | null>(null);
  // A search does not take the other records away: the post would seem free.
  const needle = q.trim().toLowerCase();
  const found = (r: Appointment) =>
    !needle ||
    [r.number, r.vehicle_name, r.reason, facts.plateOf(r), facts.clientOf(r)].some((word) =>
      String(word ?? "")
        .toLowerCase()
        .includes(needle),
    );

  return (
    <>
      <InSubBar>
        <div className="schedule-bar post-schedule-bar">
          <div className="schedule-right">
            <div className="segmented" role="group" aria-label={t("schedule.span")}>
              {(["day", "week"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={span === key}
                  // The chosen span pressed again brings today back, as in the schedule of vehicles.
                  onClick={() => show(span === key ? { day: today } : { span: key })}
                >
                  {t(`schedule.span_${key}`)}
                </button>
              ))}
            </div>
            <div className="schedule-slot">
              <DayPicker
                day={day}
                today={today}
                text={span === "week" ? `${dayText(days[0] ?? day, i18n.language)} – ${dayText(days[6] ?? day, i18n.language)}` : dayText(day, i18n.language)}
                step={span === "week" ? 7 : 1}
                onChange={(next) => show({ day: next })}
              />
            </div>
          </div>
          {/* What the colours mean stands after the calendar, as in the schedule of «Rental». */}
          <div className="schedule-legend small" role="note" aria-label={t("schedule.legend")}>
            {STATES.map((state) => (
              <span key={state} title={t(`service.state_${state}`)}>
                <span className="schedule-mark post-mark" data-state={state} />
                {t(`service.mark_${state}`)}
              </span>
            ))}
          </div>
        </div>
      </InSubBar>
      {locations.isLoading || schedule.isLoading || posts.isLoading ? <Loading /> : null}
      {places.length === 0 && locations.data ? <p className="muted">{t("service.no_locations")}</p> : null}
      <ErrorMessage error={schedule.error as never} />
      {schedule.data && posts.data
        ? places.map((location) => (
            <LocationSchedule
              key={location.id}
              location={location}
              posts={posts.data?.posts.filter((p) => p.location_id === location.id) ?? []}
              records={schedule.data?.records.filter((r) => r.location_id === location.id) ?? []}
              untimed={schedule.data?.without_time.filter((r) => r.location_id === location.id) ?? []}
              days={days}
              waiting={schedule.isPlaceholderData}
              now={now}
              facts={facts}
              found={found}
              onOpen={setOpened}
              onDay={(next) => show({ day: next, span: "day" })}
            />
          ))
        : null}
      {places.length ? (
        <p className="muted small">
          {t("service.schedule_hint")} {can("service.create") ? t("service.schedule_hint_change") : ""}
        </p>
      ) : null}
      {opened ? <RecordWindow opened={opened} facts={facts} onClose={() => setOpened(null)} /> : null}
    </>
  );
}

function dayText(day: string, language: string): string {
  return new Intl.DateTimeFormat(language, { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }).format(
    Date.parse(`${day}T00:00:00Z`),
  );
}

/** The day with its arrows and the calendar, by the look of the schedule of the vehicles. */
function DayPicker({
  day,
  today,
  text,
  step,
  onChange,
}: {
  day: string;
  today: string;
  text: string;
  step: number;
  onChange: (day: string) => void;
}) {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  const picker = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setPicking(false), []);
  useDismiss(picking, close, picker);
  const pick = (next: string) => {
    onChange(next);
    close();
  };
  return (
    <div className="actions schedule-nav">
      <button type="button" className="secondary" aria-label={t("schedule.back")} onClick={() => onChange(addDays(day, -step))}>
        ←
      </button>
      <div className="schedule-picker" ref={picker}>
        <button
          type="button"
          className="secondary schedule-date"
          aria-label={`${t("schedule.go_to")}: ${text}`}
          aria-expanded={picking}
          data-from={day}
          onClick={() => setPicking(!picking)}
        >
          <Icon name="calendar" size={18} /> {text}
        </button>
        {picking ? (
          <div className="popup schedule-pop" role="dialog" aria-label={t("schedule.go_to")}>
            <Calendar from={day} to="" today={today} single onReset={() => pick(today)} onOk={(chosen) => pick(chosen)} />
          </div>
        ) : null}
      </div>
      <button type="button" className="secondary" aria-label={t("schedule.forward")} onClick={() => onChange(addDays(day, step))}>
        →
      </button>
    </div>
  );
}

type Row = { id: string; name: string };

type StripProps = {
  location: Location;
  zone: string;
  rows: Row[];
  records: PostRecord[];
  now: Date;
  facts: BoardFacts;
  found: (record: Appointment) => boolean;
  target: (Target & { record: PostRecord }) | null;
  /** Begins to drag a record held at a place of the schedule; nothing where it may not be moved. */
  grab: (event: ReactPointerEvent, record: PostRecord, day: string) => void;
  onOpen: (record: PostRecord) => void;
};

function LocationSchedule({
  location,
  posts,
  records,
  untimed,
  days,
  waiting,
  now,
  facts,
  found,
  onOpen,
  onDay,
}: {
  location: Location;
  posts: ServicePost[];
  records: PostRecord[];
  untimed: Appointment[];
  days: string[];
  /** The records of the chosen days are still loading: the strip is not to be read or pressed,
   * its free time may be taken. */
  waiting: boolean;
  now: Date;
  facts: BoardFacts;
  found: (record: Appointment) => boolean;
  onOpen: (opened: Opened) => void;
  onDay: (day: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const zone = zoneOf(location, company);
  // An archived post takes no new records; it is shown while it has old ones to show.
  const shown = posts.filter((p) => p.state === "active" || records.some((r) => r.post_id === p.id));
  const rows: Row[] = [...shown.map((p) => ({ id: p.id, name: p.name })), { id: "", name: t("service.general_zone") }];
  const open = (record: Appointment) => onOpen({ record, location });
  const { target, grab } = useDrag(zone, (record, to) =>
    onOpen({ record, location, to: { ...movedTo(record, to.day, to.minute, zone), postId: to.postId } }),
  );
  const strip: StripProps = { location, zone, rows, records, now, facts, found, target, grab, onOpen: open };
  const late = records.filter((r) => r.held_by);
  const only = days.length === 1 ? days[0] : undefined;
  return (
    <Card title={`${t("contexts.service")} — ${location.name}`}>
      {/* § 16.2.4: the next record is not cancelled by itself — it is shown, and the employee
          gives it another time or another post. */}
      {late.map((r) => (
        <p key={r.id} className="alert warn post-conflict">
          {t("service.schedule_conflict", {
            number: r.number,
            vehicle: r.vehicle_name ?? "—",
            at: formatMoment(r.planned_start, zone, i18n.language),
            post: rows.find((row) => row.id === r.post_id)?.name ?? "—",
            holder: r.held_by?.number,
          })}{" "}
          {can("service.create") ? (
            <button type="button" className="link" onClick={() => open(r)}>
              {t("service.schedule_move")}
            </button>
          ) : null}
        </p>
      ))}
      {shown.length === 0 ? <p className="muted small">{t("service.schedule_no_posts")}</p> : null}
      <div className="post-schedule" aria-busy={waiting}>
        {only ? <DayStrip {...strip} day={only} waiting={waiting} /> : <WeekGrid {...strip} days={days} onDay={onDay} />}
      </div>
      {untimed.length ? (
        <div className="post-untimed">
          <h3>{t("service.schedule_without_time")}</h3>
          <div className="post-untimed-list">
            {untimed.map((r) => (
              <button key={r.id} type="button" className="post-chip" data-state={r.state} data-dim={!found(r) || undefined} onClick={() => open(r)}>
                <strong>{r.vehicle_name ?? "—"}</strong>
                <span>
                  № {r.number} · {r.reason}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/** The start of a plan in minutes from the beginning of a shown day; before it — below zero. */
function startFrom(record: PostRecord, day: string, zone: string): number {
  const [date = day, time = "00:00"] = toLocalInput(new Date(record.planned_start ?? record.start), zone).split("T");
  return minutesOf(time) + ((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000) * DAY_MINUTES;
}

/** A planned record is dragged to another time and another post of its location. What it is
 * dragged to is shown in its window and saved there, so a slip of the hand moves nobody's
 * appointment. By a finger the strip is scrolled: there the record is opened by a press. */
function useDrag(zone: string, onDrop: (record: PostRecord, to: Target) => void) {
  const can = useCan();
  const [target, setTarget] = useState<(Target & { record: PostRecord }) | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function grab(event: ReactPointerEvent, record: PostRecord, day: string) {
    if (event.pointerType === "touch" || event.button !== 0) return;
    if (record.state !== "planned" || !can("service.create")) return;
    const [x, y] = [event.clientX, event.clientY];
    const from = startFrom(record, day, zone);
    let moved = false;
    let to: Target | null = null;
    const move = (e: PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - x, e.clientY - y) < 6) return;
      moved = true;
      const track = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => el.closest<HTMLElement>("[data-post-track]"))
        .find((el) => el?.dataset.place === record.location_id);
      to = null;
      if (track) {
        // A day by its hours has a scale; a day of a week keeps the time of the record.
        const minutes = Number(track.dataset.minutes ?? 0);
        const shift = minutes ? ((e.clientX - x) / track.getBoundingClientRect().width) * minutes : 0;
        to = {
          postId: track.dataset.postTrack ?? "",
          day: track.dataset.day ?? day,
          minute: snap(shift) === 0 ? from : snap(from + shift),
        };
      }
      setTarget(to ? { ...to, record } : null);
    };
    const finish = (drop: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      stop.current = null;
      setTarget(null);
      if (!moved) return;
      // The press that ends a drag is not a press on what is under it.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      const same = to && to.postId === (record.post_id ?? "") && to.day === day && to.minute === from;
      if (drop && to && !same) onDrop(record, to);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    stop.current = cancel;
  }
  return { target, grab };
}

/** What a record is called for a screen reader and under the pointer. */
function useRecordTitle(zone: string, facts: BoardFacts) {
  const { t, i18n } = useTranslation();
  return (r: PostRecord) =>
    [
      `№ ${r.number}`,
      r.vehicle_name,
      facts.plateOf(r),
      r.is_internal ? t("orders.internal_order") : facts.clientOf(r),
      `${formatMoment(r.start, zone, i18n.language)} — ${r.until_now ? t("service.schedule_until_now") : formatMoment(r.end, zone, i18n.language)}`,
      t(`service.state_${r.state}`),
      r.held_by ? t("service.schedule_held", { number: r.held_by.number }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
}

/** A day by the hours: a line for each post, the general zone last. */
function DayStrip({ location, zone, rows, records, now, facts, found, target, grab, onOpen, day, waiting }: StripProps & { day: string; waiting: boolean }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const navigate = useNavigate();
  // A free time pressed begins an operation — in a window, or on its page, as in the profile.
  const inWindow = useCardsInWindow();
  const [asked, setAsked] = useState<string | null>(null);
  const title = useRecordTitle(zone, facts);
  const strip = useRef<HTMLDivElement>(null);
  const placed = records.flatMap((record) => {
    const span = spanOn(record.start, record.end, day, zone);
    return span ? [{ record, span }] : [];
  });
  const hours = openHours(location, day);
  const axis = axisOf(
    hours,
    placed.map((p) => p.span),
  );
  const length = axis.to - axis.from;
  const count = length / 60;
  const part = (minutes: number) => `${(minutes / length) * 100}%`;
  const [nowDay = "", nowTime = "00:00"] = toLocalInput(now, zone).split("T");
  const present = nowDay === day ? minutesOf(nowTime) : -1;
  const inSight = present >= axis.from && present <= axis.to;

  // A day longer than the screen opens at the present hour, or at the first record.
  const first = placed[0]?.span.from;
  useEffect(() => {
    const box = strip.current;
    if (!box || waiting) return;
    const at = inSight ? present : (first ?? axis.from);
    const track = box.querySelector<HTMLElement>(".post-track")?.offsetWidth ?? 0;
    box.scrollLeft = Math.max(0, ((at - 60 - axis.from) / length) * track);
    // Only when another day is opened: afterwards the strip stays where its user has put it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, waiting]);

  return (
    <>
      {asked !== null ? <NewOperationWindow asked={asked} onClose={() => setAsked(null)} /> : null}
      {hours.length === 0 ? <p className="muted small">{t("service.schedule_closed_day")}</p> : null}
      <div className="post-strip" ref={strip}>
        <div style={{ minWidth: 160 + count * 72 }}>
          <div className="post-row post-hours" aria-hidden="true">
            <div className="schedule-name" />
            <div className="post-scale">
              {Array.from({ length: count }, (_, i) => (
                <span key={i}>{clock(axis.from + i * 60)}</span>
              ))}
              {inSight ? <span className="post-now" style={{ left: part(present - axis.from) }} /> : null}
            </div>
          </div>
          {rows.map((row) => {
            const here = placed.filter((p) => (p.record.post_id ?? "") === row.id);
            const lines = linesOf(here.map((p) => p.span));
            const over = target && target.postId === row.id && target.day === day ? target : null;
            return (
              <div key={row.id} className="post-row" role="group" aria-label={row.name}>
                <div className="schedule-name">{row.name}</div>
                <div
                  className={`post-track${over ? " over" : ""}`}
                  data-post-track={row.id}
                  data-place={location.id}
                  data-day={day}
                  data-minutes={length}
                  data-free={can("service.create") || undefined}
                  style={{ height: (Math.max(-1, ...lines) + 1 || 1) * LINE + 4, backgroundSize: `${100 / count}% 100%` }}
                  onClick={(event) => {
                    if (event.target !== event.currentTarget || !can("service.create")) return;
                    const box = event.currentTarget.getBoundingClientRect();
                    const at = axis.from + ((event.clientX - box.left) / box.width) * length;
                    // The beginning of the pressed half an hour; the end is set by hand (§ 16.2.3).
                    const start = `${day}T${clock(Math.min(Math.floor(at / 30) * 30, DAY_MINUTES - 30))}`;
                    const asked = new URLSearchParams({ location: location.id, post: row.id, start });
                    if (inWindow) setAsked(asked.toString());
                    else navigate(companyPath(company, `/service/operations/new?${asked.toString()}`));
                  }}
                >
                  {closedHours(hours, axis).map((c) => (
                    <span key={c.from} className="post-closed" style={{ left: part(c.from - axis.from), width: part(c.to - c.from) }} />
                  ))}
                  {inSight ? <span className="post-now" style={{ left: part(present - axis.from) }} /> : null}
                  {here.map(({ record, span }, i) => (
                    <button
                      key={record.id}
                      type="button"
                      className="post-record"
                      data-state={record.state}
                      data-held={record.held_by ? "" : undefined}
                      data-dim={!found(record) || undefined}
                      data-dragged={target?.record.id === record.id || undefined}
                      title={title(record)}
                      aria-label={title(record)}
                      style={{ left: part(span.from - axis.from), width: part(span.to - span.from), top: 4 + (lines[i] ?? 0) * LINE }}
                      onPointerDown={(event) => grab(event, record, day)}
                      onClick={() => onOpen(record)}
                    >
                      <strong>{record.vehicle_name ?? "—"}</strong>
                      <span className="post-when">
                        {clock(span.from)}–{record.until_now ? t("service.schedule_until_now") : clock(span.to)}
                        {record.is_internal ? null : <span className="post-client"> {facts.clientOf(record)}</span>}
                      </span>
                    </button>
                  ))}
                  {over ? <Ghost target={over} zone={zone} axis={axis} part={part} /> : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** Where the dragged record will stand, with its new time. */
function Ghost({
  target,
  zone,
  axis,
  part,
}: {
  target: Target & { record: PostRecord };
  zone: string;
  axis: { from: number; to: number };
  part: (minutes: number) => string;
}) {
  const to = movedTo(target.record, target.day, target.minute, zone);
  const lasts = (Date.parse(target.record.planned_end ?? "") - Date.parse(target.record.planned_start ?? "")) / 60_000;
  const from = Math.max(target.minute, axis.from);
  const until = Math.min(target.minute + lasts, axis.to);
  if (until <= from) return null;
  return (
    <span className="post-ghost" style={{ left: part(from - axis.from), width: part(until - from) }}>
      {to.start.slice(11)}–{to.end.slice(11)}
    </span>
  );
}

/** A week by the days: what stands on each post on each of them, in the order of the time. */
function WeekGrid({
  location,
  zone,
  rows,
  records,
  now,
  facts,
  found,
  target,
  grab,
  onOpen,
  days,
  onDay,
}: StripProps & { days: string[]; onDay: (day: string) => void }) {
  const { t, i18n } = useTranslation();
  const title = useRecordTitle(zone, facts);
  const today = toLocalInput(now, zone).slice(0, 10);
  // A week wider than the screen opens at its middle — the chosen day.
  const strip = useRef<HTMLDivElement>(null);
  const chosen = days[3];
  useEffect(() => {
    const box = strip.current;
    const cell = box?.querySelector<HTMLElement>(`.post-day[data-day="${chosen}"]`);
    const name = box?.querySelector<HTMLElement>(".schedule-name");
    if (box && cell && name && box.scrollWidth > box.clientWidth) {
      box.scrollLeft += cell.getBoundingClientRect().left - box.getBoundingClientRect().left - name.offsetWidth;
    }
  }, [chosen]);
  const name = new Intl.DateTimeFormat(i18n.language, { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
  return (
    <div className="post-strip" ref={strip}>
      <div style={{ minWidth: 900 }}>
        <div className="post-row post-week">
          <div className="schedule-name" />
          {days.map((day) => (
            <button key={day} type="button" className="post-day" data-day={day} data-today={day === today || undefined} onClick={() => onDay(day)}>
              {name.format(Date.parse(`${day}T00:00:00Z`))}
              {openHours(location, day).length === 0 ? <small>{t("service.schedule_closed")}</small> : null}
            </button>
          ))}
        </div>
        {rows.map((row) => (
          <div key={row.id} className="post-row post-week" role="group" aria-label={row.name}>
            <div className="schedule-name">{row.name}</div>
            {days.map((day) => {
              const here = records.flatMap((record) => {
                const span = (record.post_id ?? "") === row.id ? spanOn(record.start, record.end, day, zone) : null;
                return span ? [{ record, span }] : [];
              });
              const over = target && target.postId === row.id && target.day === day ? target : null;
              return (
                <div
                  key={day}
                  className={`post-cell${over ? " over" : ""}`}
                  data-post-track={row.id}
                  data-place={location.id}
                  data-day={day}
                  data-closed={openHours(location, day).length === 0 || undefined}
                >
                  {here.map(({ record, span }) => (
                    <button
                      key={record.id}
                      type="button"
                      className="post-chip"
                      data-state={record.state}
                      data-held={record.held_by ? "" : undefined}
                      data-dim={!found(record) || undefined}
                      data-dragged={target?.record.id === record.id || undefined}
                      title={title(record)}
                      aria-label={title(record)}
                      onPointerDown={(event) => grab(event, record, day)}
                      onClick={() => onOpen(record)}
                    >
                      <span>
                        {/* A record of several days: the time only where it begins or ends. */}
                        {Date.parse(record.start) < Date.parse(fromLocalInput(`${day}T00:00`, zone)) ? "…" : clock(span.from)}–
                        {Date.parse(record.end) > Date.parse(fromLocalInput(`${addDays(day, 1)}T00:00`, zone)) ? "…" : record.until_now ? t("service.schedule_until_now") : clock(span.to)}
                      </span>
                      <strong>{record.vehicle_name ?? "—"}</strong>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The window of a record: what it is, and its time and post until the service starts. */
function RecordWindow({ opened, facts, onClose }: { opened: Opened; facts: BoardFacts; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const queryClient = useQueryClient();
  const { record, location, to } = opened;
  const zone = zoneOf(location, company);
  const posts = useServicePosts();
  const local = (value: string | null) => (value ? toLocalInput(new Date(value), zone) : "");
  const [start, setStart] = useState(to?.start ?? local(record.planned_start));
  const [end, setEnd] = useState(to?.end ?? local(record.planned_end));
  const [postId, setPostId] = useState(to?.postId ?? record.post_id ?? "");
  const plan = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/operations/${record.id}/plan`,
  );
  const editable = changeable(record) && can("service.create");
  const client = record.is_internal ? t("orders.internal_order") : facts.clientOf(record);
  const booking = facts.bookingOf(record);
  const when = (value: string) => formatMoment(value, zone, i18n.language);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await plan.run({
      planned_start: start ? fromLocalInput(start, zone) : null,
      planned_end: end ? fromLocalInput(end, zone) : null,
      post_id: postId || null,
      expected_version: record.version,
    });
    if (!result) return;
    onClose();
    for (const key of OPERATION_KEYS) await queryClient.invalidateQueries({ queryKey: [key] });
  }
  return (
    <Modal
      title={`№ ${record.number} · ${record.vehicle_name ?? "—"}`}
      onClose={onClose}
      beside={<span className="badge">{t(`service.state_${record.state}`)}</span>}
    >
      <div className="stack">
        {record.held_by ? <p className="alert warn">{t("service.schedule_held", { number: record.held_by.number })}</p> : null}
        <dl className="facts">
          {[
            [t("vehicles.plate"), facts.plateOf(record)],
            [t("rentals.client"), client],
            [t("service.reason"), record.reason],
            // What it really takes stands apart from the plan (§ 16.2.3).
            [t("service.schedule_occupied"), record.state !== "planned" && record.start && record.end ? `${when(record.start)} — ${record.until_now ? t("service.schedule_until_now") : when(record.end)}` : ""],
            [t("schedule.kind_booking"), booking ? when(booking) : ""],
          ]
            .filter(([, value]) => value)
            .map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
        {to ? <p className="muted small">{t("service.schedule_check")}</p> : null}
        {editable ? (
          <form className="stack" onSubmit={submit}>
            <Field label={t("service.planned_start")}>
              <MomentField value={start} onChange={setStart} />
            </Field>
            <Field label={t("service.planned_end")}>
              <MomentField value={end} onChange={setEnd} />
            </Field>
            <PostSelect
              posts={(posts.data?.posts ?? []).filter((p) => p.location_id === location.id && p.state === "active")}
              value={postId}
              onChange={setPostId}
            />
            <ErrorMessage error={plan.error} />
            <div className="actions">
              <button type="submit" disabled={plan.pending}>
                {t("common.save")}
              </button>
              <Link className="button secondary" to={companyPath(company, `/service/operations/${record.id}`)}>
                {t("service.schedule_open")}
              </Link>
            </div>
          </form>
        ) : (
          <div className="actions">
            <Link className="button secondary" to={companyPath(company, `/service/operations/${record.id}`)}>
              {t("service.schedule_open")}
            </Link>
          </div>
        )}
      </div>
    </Modal>
  );
}
