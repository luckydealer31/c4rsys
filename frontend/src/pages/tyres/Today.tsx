import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { TyreBoard, TyreVisit } from "../../api/types";
import { ErrorMessage, Loading } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { clockText } from "../../time";
import { useTyreBoard } from "./hooks";
import { FinishWindow, PostWindow, useVisitStep } from "./VisitWindows";
import { freePosts, lasting, minutesSince, sizeText, totalText, visitFits, worksText } from "./words";

/** The tyre fitting now (customer's decision of 26.12.2026): the posts — which of them is free —
 * and whom to call next: whose appointment has come goes first, the others by their arrival. The
 * order is a hint: any of them may be called. */
export function Today({ locationId, zone, q }: { locationId: string; zone: string; q: string }) {
  const { t, i18n } = useTranslation();
  const query = useTyreBoard(locationId);
  const board = query.data;
  if (!board) return query.isLoading ? <Loading /> : <ErrorMessage error={query.error} />;
  const fits = (visit: TyreVisit) => visitFits(visit, q);
  const [next] = board.queue;
  const queue = board.queue.filter(fits);
  const planned = board.planned.filter(fits);
  const working = board.working.filter(fits);
  return (
    <div className="tyre-today">
      <section aria-label={t("tyres.posts")} className="tyre-posts">
        {board.posts.map((post) => (
          <article key={post.id} className={`card tyre-post${post.visit ? "" : " free"}`} aria-label={post.name} data-testid="tyre-post">
            <div className="tyre-post-head">
              <h2>{post.name}</h2>
              <span className={`badge ${post.visit ? "warn" : "ok"}`}>{t(post.visit ? "tyres.taken" : "tyres.free")}</span>
            </div>
            {post.visit ? (
              <OnPost visit={post.visit} now={board.now} />
            ) : (
              <FreePost postId={post.id} next={next} />
            )}
            {post.next_appointment ? (
              <p className="muted small tyre-kept">
                {t("tyres.kept_for", { number: post.next_appointment.number, at: clockText(post.next_appointment.planned_start, board.now, zone, i18n.language) })}
              </p>
            ) : null}
          </article>
        ))}
        {working.map((visit) => (
          <article key={visit.id} className="card tyre-post" aria-label={visit.vehicle_name}>
            <OnPost visit={visit} now={board.now} />
          </article>
        ))}
        {board.posts.length === 0 && board.working.length === 0 ? <p className="muted">{t("tyres.nobody_works")}</p> : null}
      </section>

      <section className="card tyre-queue" aria-labelledby="tyre-queue">
        <h2 id="tyre-queue">
          {t("tyres.queue")} {board.queue.length ? <span className="muted">{board.queue.length}</span> : null}
        </h2>
        {board.queue.length === 0 ? <p className="muted">{t("tyres.queue_empty")}</p> : null}
        {board.queue.length > 0 && queue.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        <ol className="tyre-list">
          {queue.map((visit) => (
            <Waiting key={visit.id} visit={visit} board={board} zone={zone} first={visit.id === next?.id} />
          ))}
        </ol>
      </section>

      <section className="card tyre-queue" aria-labelledby="tyre-planned">
        <h2 id="tyre-planned">
          {t("tyres.planned")} {board.planned.length ? <span className="muted">{board.planned.length}</span> : null}
        </h2>
        {board.planned.length === 0 ? <p className="muted">{t("tyres.planned_empty")}</p> : null}
        {board.planned.length > 0 && planned.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
        <ul className="tyre-list">
          {planned.map((visit) => (
            <Expected key={visit.id} visit={visit} now={board.now} zone={zone} />
          ))}
        </ul>
      </section>
    </div>
  );
}

/** The vehicle, its client and what is done to it. */
function About({ visit }: { visit: TyreVisit }) {
  const { t } = useTranslation();
  const company = useCompany();
  const total = totalText(visit, t);
  return (
    <div className="tyre-about">
      <Link to={companyPath(company, `/tyres/visits/${visit.id}`)}>
        <strong>{visit.vehicle_name}</strong>
      </Link>
      {visit.client ? <span className="muted small">{[visit.client.name, visit.client.phone].filter(Boolean).join(", ")}</span> : null}
      {visit.is_internal ? <span className="muted small">{t("orders.internal")}</span> : null}
      <span className="small">{[sizeText(visit), worksText(visit)].filter(Boolean).join(": ") || t("tyres.works_unknown")}</span>
      {visit.note ? <span className="small">{visit.note}</span> : null}
      {total ? <span className="small">{total}</span> : null}
    </div>
  );
}

function OnPost({ visit, now }: { visit: TyreVisit; now: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const company = useCompany();
  const [finishing, setFinishing] = useState(false);
  return (
    <>
      <About visit={visit} />
      <p className="muted small">{t("tyres.in_work", { time: lasting(minutesSince(visit.started_at, now), t) })}</p>
      {can("tyres.work") ? (
        <div className="actions">
          {visit.jobs.length ? (
            <button type="button" onClick={() => setFinishing(true)}>
              {t("tyres.finish")}
            </button>
          ) : (
            // Taken onto the post by the telephone, before anybody knew what is to be done.
            <Link className="button" to={companyPath(company, `/tyres/visits/${visit.id}`)}>
              {t("tyres.put_works")}
            </Link>
          )}
        </div>
      ) : null}
      {finishing ? <FinishWindow visit={visit} onClose={() => setFinishing(false)} /> : null}
    </>
  );
}

function FreePost({ postId, next }: { postId: string; next: TyreBoard["queue"][number] | undefined }) {
  const can = useCan();
  const { t } = useTranslation();
  if (!next) return <p className="muted">{t("tyres.nobody_waits")}</p>;
  if (!can("tyres.work")) return <p>{t("tyres.call_next", { vehicle: next.vehicle_name })}</p>;
  return <Call postId={postId} visit={next} />;
}

function Call({ postId, visit }: { postId: string; visit: TyreVisit }) {
  const { t } = useTranslation();
  const start = useVisitStep(visit, "start");
  return (
    <>
      <div className="actions">
        <button type="button" disabled={start.pending} onClick={() => void start.go({ post_id: postId })}>
          {t("tyres.call_next", { vehicle: visit.vehicle_name })}
        </button>
      </div>
      <ErrorMessage error={start.error} />
    </>
  );
}

function Waiting({ visit, board, zone, first }: { visit: TyreBoard["queue"][number]; board: TyreBoard; zone: string; first: boolean }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const start = useVisitStep(visit, "start");
  const [choosing, setChoosing] = useState(false);
  const free = freePosts(board);
  const withPosts = board.posts.length > 0;
  const [only] = free;
  return (
    <li className={first ? "first" : undefined}>
      <About visit={visit} />
      <div className="tyre-side">
        {first ? <span className="badge ok">{t("tyres.next")}</span> : null}
        {visit.planned_start ? (
          <span className={`badge${visit.by_appointment ? " warn" : ""}`}>{t("tyres.by_time", { at: clockText(visit.planned_start, board.now, zone, i18n.language) })}</span>
        ) : null}
        <span className="muted small">{t("tyres.waits", { time: lasting(minutesSince(visit.arrived_at, board.now), t) })}</span>
        {can("tyres.work") ? (
          <button
            type="button"
            className="secondary small"
            aria-label={`${t(withPosts ? "tyres.to_post" : "tyres.start")}: ${visit.vehicle_name}`}
            disabled={start.pending || (withPosts && free.length === 0)}
            title={withPosts && free.length === 0 ? t("tyres.all_taken") : undefined}
            onClick={() => (free.length > 1 ? setChoosing(true) : void start.go({ post_id: only?.id ?? null }))}
          >
            {t(withPosts ? "tyres.to_post" : "tyres.start")}
          </button>
        ) : null}
      </div>
      <ErrorMessage error={start.error} />
      {choosing ? <PostWindow visit={visit} board={board} onClose={() => setChoosing(false)} /> : null}
    </li>
  );
}

function Expected({ visit, now, zone }: { visit: TyreBoard["planned"][number]; now: string; zone: string }) {
  const { t, i18n } = useTranslation();
  const can = useCan();
  const arrive = useVisitStep(visit, "arrive");
  return (
    <li>
      <About visit={visit} />
      <div className="tyre-side">
        <strong>{visit.planned_start ? clockText(visit.planned_start, now, zone, i18n.language) : "—"}</strong>
        {visit.late ? <span className="badge warn">{t("tyres.late")}</span> : null}
        {visit.post_name ? <span className="muted small">{visit.post_name}</span> : null}
        {can("tyres.create") || can("tyres.work") ? (
          <button type="button" className="secondary small" aria-label={`${t("tyres.came")}: ${visit.vehicle_name}`} disabled={arrive.pending} onClick={() => void arrive.go()}>
            {t("tyres.came")}
          </button>
        ) : null}
      </div>
      <ErrorMessage error={arrive.error} />
    </li>
  );
}
