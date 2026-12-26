import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { ApiError } from "../../api/client";
import type { TyreJob, TyreVisit } from "../../api/types";
import { Card, ErrorMessage, IconButton, Loading } from "../../components/ui";
import { BackTitle } from "../../layout/BackTitle";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { formatMoment } from "../../time";
import { useLocations } from "../settings/LocationsPage";
import { FINAL, usePrices, useTyreBoard, useTyreCatalog, useTyreVisit, zoneOf } from "./hooks";
import { CompositionWindow, ExecutorsWindow, FinishWindow, PlanWindow, PostWindow, PriceWindow, ReasonWindow, useVisitStep } from "./VisitWindows";
import { hasTwo, totalText, wheels } from "./words";

type Shown = "composition" | "plan" | "post" | "finish" | "cancel" | "reopen" | { price: string } | { executors: string };

/** A visit: what is done and for how much, by whom, and its next step. */
export function TyreVisitPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const company = useCompany();
  const can = useCan();
  const query = useTyreVisit(id);
  const catalog = useTyreCatalog();
  const locations = useLocations();
  const [shown, setShown] = useState<Shown | null>(null);
  const visit = query.data?.visit;
  const open = visit !== undefined && !FINAL.includes(visit.state);
  const board = useTyreBoard(open ? visit.location_id : undefined);
  if (query.isLoading) return <Loading />;
  if (!visit) return <ErrorMessage error={query.error instanceof ApiError ? query.error : null} />;
  const location = locations.data?.locations.find((l) => l.id === visit.location_id);
  const zone = zoneOf(location, company);
  const close = () => setShown(null);
  const chosen = (key: "price" | "executors"): TyreJob | undefined =>
    typeof shown === "object" && shown !== null && key in shown ? visit.jobs.find((job) => job.id === Object.values(shown)[0]) : undefined;
  const priced = chosen("price");
  const performed = chosen("executors");
  const mayChange = open && (can("tyres.create") || can("tyres.work"));
  return (
    <div className="page order-page service-card">
      <BackTitle fallback={companyPath(company, "/tyres")}>
        <h1>
          {t("tyres.visit_title", { number: visit.number })}{" "}
          <span className={`badge ${visit.state === "done" ? "ok" : open ? "warn" : ""}`}>{t(`tyres.state_${visit.state}`)}</span>
        </h1>
        <div className="actions">
          {visit.state === "planned" && can("tyres.create") ? (
            <button type="button" className="secondary" onClick={() => setShown("plan")}>
              {t("tyres.change_plan")}
            </button>
          ) : null}
          {open && can("tyres.create") ? (
            <button type="button" className="secondary" onClick={() => setShown("cancel")}>
              {t("tyres.cancel")}
            </button>
          ) : null}
          {visit.state === "done" && can("tyres.reopen") ? (
            <button type="button" className="secondary" onClick={() => setShown("reopen")}>
              {t("tyres.reopen")}
            </button>
          ) : null}
          {open ? <NextStep visit={visit} withPosts={Boolean(board.data?.posts.length)} onShow={setShown} /> : null}
          {visit.state === "done" && !visit.is_internal && visit.order_state !== "closed" && can("order.view") ? (
            // The payment is of the order, with everything else that is in it.
            <Link className="button" to={companyPath(company, `/orders/${visit.order_id}`)}>
              {t("tyres.to_payment")}
            </Link>
          ) : null}
        </div>
      </BackTitle>
      <div className="order-grid">
        <div className="order-main">
          <Works
            visit={visit}
            onChange={mayChange ? () => setShown("composition") : undefined}
            onPrice={visit.state !== "cancelled" && can("tyres.price") ? (job) => setShown({ price: job.id }) : undefined}
            onExecutors={open && can("tyres.work") ? (job) => setShown({ executors: job.id }) : undefined}
          />
        </div>
        <aside className="order-aside" aria-label={t("tyres.about")}>
          <Facts visit={visit} zone={zone} locationName={location?.name} />
        </aside>
      </div>
      {shown === "composition" && catalog.data ? <CompositionWindow visit={visit} catalog={catalog.data} onClose={close} /> : null}
      {shown === "plan" && catalog.data ? <PlanWindow visit={visit} catalog={catalog.data} onClose={close} /> : null}
      {shown === "post" && board.data ? <PostWindow visit={visit} board={board.data} onClose={close} /> : null}
      {shown === "finish" ? <FinishWindow visit={visit} onClose={close} /> : null}
      {shown === "cancel" || shown === "reopen" ? <ReasonWindow visit={visit} step={shown} onClose={close} /> : null}
      {priced ? <PriceWindow visit={visit} job={priced} onClose={close} /> : null}
      {performed ? <ExecutorsWindow visit={visit} job={performed} onClose={close} /> : null}
    </div>
  );
}

/** The step the visit waits for. */
function NextStep({ visit, withPosts, onShow }: { visit: TyreVisit; withPosts: boolean; onShow: (shown: Shown) => void }) {
  const { t } = useTranslation();
  const can = useCan();
  const arrive = useVisitStep(visit, "arrive");
  const start = useVisitStep(visit, "start");
  const queue = useVisitStep(visit, "queue");
  const works = can("tyres.work");
  return (
    <>
      <ErrorMessage error={arrive.error ?? start.error ?? queue.error} />
      {visit.state === "in_progress" && works ? (
        <>
          <button type="button" className="secondary" disabled={queue.pending} onClick={() => void queue.go()}>
            {t("tyres.back_to_queue")}
          </button>
          {withPosts ? (
            <button type="button" className="secondary" onClick={() => onShow("post")}>
              {t(visit.post_id ? "tyres.other_post" : "tyres.to_post")}
            </button>
          ) : null}
          <button type="button" disabled={visit.jobs.length === 0} onClick={() => onShow("finish")}>
            {t("tyres.finish")}
          </button>
        </>
      ) : null}
      {visit.state === "waiting" && works ? (
        <button type="button" disabled={start.pending} onClick={() => (withPosts ? onShow("post") : void start.go())}>
          {t(withPosts ? "tyres.to_post" : "tyres.start")}
        </button>
      ) : null}
      {visit.state === "planned" && (works || can("tyres.create")) ? (
        <button type="button" disabled={arrive.pending} onClick={() => void arrive.go()}>
          {t("tyres.came")}
        </button>
      ) : null}
    </>
  );
}

function Works({
  visit,
  onChange,
  onPrice,
  onExecutors,
}: {
  visit: TyreVisit;
  onChange?: () => void;
  onPrice?: (job: TyreJob) => void;
  onExecutors?: (job: TyreJob) => void;
}) {
  const { t } = useTranslation();
  const seen = usePrices();
  const two = hasTwo(visit);
  return (
    <section className="card" data-testid="tyre-works">
      <div className="order-contents-head">
        <h2>{t("tyres.works")}</h2>
        {onChange ? (
          <div className="actions">
            <button type="button" className="secondary small" onClick={onChange}>
              {t(visit.jobs.length ? "tyres.change_works" : "tyres.put_works")}
            </button>
          </div>
        ) : null}
      </div>
      {visit.jobs.length === 0 ? <p className="muted">{t("tyres.works_unknown")}</p> : null}
      {visit.jobs.length ? (
        <table className="tyre-jobs">
          <thead>
            <tr>
              <th>{t("tyres.work")}</th>
              <th>{t("tyres.count")}</th>
              <th>{t("tyres.executors")}</th>
              {seen ? <th className="num">{t("tyres.price")}</th> : null}
            </tr>
          </thead>
          <tbody>
            {visit.jobs.map((job) => (
              <tr key={job.id}>
                <td>
                  {job.name}
                  {two && job.radius ? <span className="muted"> R{job.radius}</span> : null}
                </td>
                <td>{job.kind === "complex" ? t("tyres.complex_one") : job.quantity}</td>
                <td>
                  <span className="tyre-cell">
                    {job.executors.map((e) => e.name).join(", ") || <span className="muted">—</span>}
                    {onExecutors ? <IconButton icon="edit" label={`${t("tyres.executors")}: ${job.name}`} onClick={() => onExecutors(job)} /> : null}
                  </span>
                </td>
                {seen ? (
                  <td className="num">
                    <span className="tyre-cell end">
                      <span>
                        {job.price === null ? <span className="badge warn">{t("tyres.no_price")}</span> : `${job.price} ${job.currency}`}
                        {job.manual_price ? <span className="muted small"> {t("tyres.by_hand")}</span> : null}
                      </span>
                      {onPrice ? <IconButton icon="edit" label={`${t("tyres.price")}: ${job.name}`} onClick={() => onPrice(job)} /> : null}
                    </span>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          {seen ? (
            <tfoot>
              <tr>
                <td colSpan={3}>{t("tyres.total")}</td>
                <td className="num">
                  <strong>{totalText(visit, t)}</strong>
                </td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      ) : null}
    </section>
  );
}

function Facts({ visit, zone, locationName }: { visit: TyreVisit; zone: string; locationName?: string }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const when = (value: string | null) => formatMoment(value, zone, i18n.language);
  const rows: [string, React.ReactNode][] = [
    [t("tyres.vehicle"), <Link key="v" to={companyPath(company, `/vehicles/${visit.vehicle_card_id}`)}>{visit.vehicle_name}</Link>],
    [
      t("rentals.client"),
      visit.is_internal ? (
        t("orders.internal")
      ) : visit.client ? (
        <span key="c">
          {can("client.list") ? <Link to={companyPath(company, `/clients/${visit.client.id}`)}>{visit.client.name}</Link> : visit.client.name}
          {visit.client.phone ? <span className="muted small"> {visit.client.phone}</span> : null}
        </span>
      ) : null,
    ],
    [
      t("orders.order"),
      can("order.view") ? (
        <Link key="o" to={companyPath(company, `/orders/${visit.order_id}`)}>№ {visit.order_number}</Link>
      ) : (
        `№ ${visit.order_number}`
      ),
    ],
    [t("tyres.vehicle_type"), visit.vehicle_type_name],
    [t("tyres.radius"), wheels(visit)],
    [t("tyres.special"), visit.surcharges.map((s) => s.name).join(", ")],
    [t("tyres.note"), visit.note],
    [t("tyres.where"), [locationName, visit.post_name].filter(Boolean).join(", ")],
    [t("tyres.appointment"), visit.planned_start ? when(visit.planned_start) : null],
    [t("tyres.arrived"), visit.arrived_at ? when(visit.arrived_at) : null],
    [t("tyres.started"), visit.started_at ? when(visit.started_at) : null],
    [t("tyres.finished"), visit.finished_at && visit.state === "done" ? when(visit.finished_at) : null],
    [t("tyres.reason"), visit.state === "cancelled" ? visit.end_reason : null],
  ];
  return (
    <Card>
      <dl className="facts">
        {rows.map(([name, value]) =>
          value ? (
            <div key={name} style={{ display: "contents" }}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
    </Card>
  );
}
