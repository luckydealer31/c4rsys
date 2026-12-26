import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, Route, Routes, useNavigate, useParams } from "react-router";

import { api } from "../api/client";
import { useApi } from "../api/queries";
import type { IncomingLink, IncomingOwnerRequest, SaleOffer, User } from "../api/types";
import { useCommand } from "../api/useCommand";
import { Card, ErrorMessage, Field, IconButton, Loading, Modal } from "../components/ui";
import { RailLink } from "../layout/AppShell";
import { UserMenu } from "../layout/UserMenu";
import { LinkRequests } from "../pages/account/LinkRequests";
import { OwnerRequests } from "../pages/account/OwnerRequests";
import { GiveFreshData } from "../pages/clients/DataRequests";
import { ProfilePage } from "../pages/account/ProfilePage";
import { PhotoThumb } from "../pages/inspections/Media";
import { downloadKey, signedName } from "../pages/documents/SignedPdf";
import { deviceTimeZone, formatMoment } from "../time";
import { GarageVehicle } from "./GarageVehicle";

/** Whether this address serves the personal cabinet (customer's decision of 30.10.2026: its
 * own domain with its own sign-in; the B2B domain keeps the company interface) or the internal
 * interface of the system staff (decision В-11.1). */
export function useSite() {
  return useQuery({
    queryKey: ["site"],
    queryFn: () => api<{ cabinet: boolean; staff?: boolean; captcha_site_key?: string | null }>("/site"),
    staleTime: Infinity,
    retry: false,
    networkMode: "always",
  });
}

type WorkingCompany = {
  public_id: string;
  display_name: string;
  position_code: string;
  position_name: string;
  url: string;
};

type LinkedCompany = {
  link_id: string;
  company: { public_id: string; display_name: string };
  card_type: "client" | "counterparty" | "investor";
  state: "accepted" | "broken";
  linked_at: string | null;
  broken_at: string | null;
};

type Operation = {
  type: "rental" | "extra_service" | "service" | "tyres" | "sale";
  id: string;
  state: string;
  vehicle?: string;
  title?: string;
  start?: string | null;
  end?: string | null;
  issue_place?: string;
  return_place?: string;
  quantity?: string | number | null;
  amount?: string;
  currency?: string;
  works?: { name: string; state: string }[];
  materials?: { name: string; quantity: string; unit: string }[];
};

type HistoryOrder = {
  id: string;
  number: number;
  state: string;
  created_at: string;
  closed_at: string | null;
  operations: Operation[];
  lines: { source: string; name: string; currency: string; amount: string }[];
  amounts: Record<string, { charged: string; paid: string; to_pay: string; overpaid: string }>;
  cost_changes: { at: string; source: string; name: string; currency: string; difference: string; reason: string }[];
  approvals: {
    id: string;
    item_type: string;
    title: string;
    state: string;
    answered_at: string | null;
    /** While the request waits: what the work is for (customer's decision of 26.12.2026). */
    findings: { description: string; photos: string[] }[];
  }[];
};

type CabinetDocument = {
  id: string;
  company: { public_id: string; display_name: string };
  number: number;
  title: string;
  kind: string;
  kind_code: string;
  document_date: string;
  version_number: number | null;
  signer: { id: string; state: string; name: string; decided_at: string | null } | null;
  content?: string;
  has_file?: boolean;
  file_id?: string | null;
  file_name?: string;
  /** The sealed PDF of the version this client signed (decision П-3 of 24.12.2026). */
  signed_pdf?: boolean;
  signed_pdf_separate?: boolean;
};

function useWhen() {
  const { i18n } = useTranslation();
  return (value: string | null | undefined) => formatMoment(value, deviceTimeZone(), i18n.language);
}

function useSaleOffers() {
  return useApi<{ offers: SaleOffer[] }>(["cabinet-sale-offers"], "/cabinet/sale-offers");
}

/** How many requests wait for the person's answer — shown on «Requests» (customer's remark of
 * 25.11.2026). The same queries as the lists, so an answer there updates the number. */
function useWaitingRequests(): number {
  const owners = useQuery({
    queryKey: ["incoming-owner-requests", "/owner-requests"],
    queryFn: async () => (await api<{ requests: IncomingOwnerRequest[] }>("/owner-requests")).requests,
  });
  const links = useQuery({
    queryKey: ["incoming-links", "/profile-links"],
    queryFn: async () => (await api<{ links: IncomingLink[] }>("/profile-links")).links,
  });
  const offers = useSaleOffers();
  return (
    (offers.data?.offers ?? []).length +
    (owners.data ?? []).filter((r) => r.state === "open").length +
    (links.data ?? []).filter((l) => l.state === "pending").length
  );
}

/** The frame of the personal cabinet: its own sections, no companies' interface (§ 7.1.2). */
function CabinetShell({ user, children }: { user: User; children: ReactNode }) {
  const { t } = useTranslation();
  const waiting = useWaitingRequests();
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          c4rsys · {t("cabinet.title")}
        </Link>
        <span className="spacer" />
        <UserMenu user={user} />
      </header>
      <div className="shell-body">
        <aside className="sidebar">
          <nav className="rail">
            <RailLink to="/" icon="companies" label={t("cabinet.companies")} />
            <RailLink to="/documents" icon="documents" label={t("cabinet.documents")} />
            <RailLink to="/garage" icon="garage" label={t("cabinet.garage")} />
            <RailLink to="/requests" icon="invitations" label={t("cabinet.requests")} count={waiting} />
            <RailLink to="/profile" icon="user" label={t("cabinet.profile")} />
          </nav>
        </aside>
        <main className="shell-main">{children}</main>
      </div>
    </div>
  );
}

export function CabinetApp({ user }: { user: User }) {
  const page = (node: ReactNode) => <CabinetShell user={user}>{node}</CabinetShell>;
  return (
    <Routes>
      <Route path="/" element={page(<CabinetHome />)} />
      <Route path="/companies/:linkId" element={page(<CompanyHistory />)} />
      <Route path="/documents" element={page(<DocumentsList />)} />
      <Route path="/documents/:id" element={page(<DocumentView />)} />
      <Route path="/garage" element={page(<Garage />)} />
      <Route path="/garage/:vehicleId" element={page(<GarageVehicle />)} />
      <Route path="/requests" element={page(<Requests />)} />
      <Route path="/profile" element={page(<ProfilePage user={user} />)} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function CabinetHome() {
  const { t } = useTranslation();
  const when = useWhen();
  const companies = useApi<{ companies: LinkedCompany[]; working?: WorkingCompany[] }>(
    ["cabinet-companies"],
    "/cabinet/companies",
  );
  const working = companies.data?.working ?? [];
  return (
    <div className="page">
      <h1>{t("cabinet.companies")}</h1>
      <LinkRequests base="/profile-links" title={t("links.my_title")} hideEmpty pendingOnly />
      {/* The companies the person owns or works in stand apart from those the person is a
          client of (decision of 14.11.2026): tiles with the name only. They do not lead to the
          working interface: the cabinet is the person's own side, a company is not managed from
          it (customer's decision of 04.12.2026). */}
      {working.length ? (
        <Card title={t("cabinet.working_title")}>
          <div className="company-tiles" data-testid="working-companies">
            {working.map((c) => (
              <div key={c.public_id} className="company-tile">
                <strong>{c.display_name}</strong>
                <span className="muted small">{c.public_id}</span>
                <span className="muted small">
                  {c.position_name || (c.position_code ? t(`positions.${c.position_code}`) : t("cabinet.working_owner"))}
                </span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      <Card title={t("cabinet.client_title")}>
        {companies.isLoading ? <Loading /> : null}
        {companies.data?.companies.length === 0 ? <p className="muted">{t("cabinet.no_companies")}</p> : null}
        {/* One tile for a company, whatever the number of its links with the person and their
            breaks; the links and the history are inside (customer's remark of 09.12.2026). */}
        <div className="company-tiles" data-testid="linked-companies">
          {groupLinks(companies.data?.companies ?? []).map((g) => (
            <Link key={g.primary.company.public_id} className="company-tile" to={`/companies/${g.primary.link_id}`}>
              <strong>{g.primary.company.display_name}</strong>
              <span className="muted small">{g.primary.company.public_id}</span>
              <span className="muted small">{g.roles.map((r) => t(`cabinet.role_${r}`)).join(", ")}</span>
              {g.primary.state === "broken" ? (
                <span className="muted small">{t("cabinet.link_broken", { at: when(g.primary.broken_at) })}</span>
              ) : null}
            </Link>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** The links of a person with one company as one group: the link that is opened first — a
 * confirmed one before a broken one, the client's before the others, the latest among equal —
 * and what the person is for the company by the links that last (by all, if none lasts). */
function groupLinks(links: LinkedCompany[]): { primary: LinkedCompany; roles: LinkedCompany["card_type"][]; links: LinkedCompany[] }[] {
  const rank = (l: LinkedCompany) => (l.state === "accepted" ? 0 : 2) + (l.card_type === "client" ? 0 : 1);
  const groups = new Map<string, LinkedCompany[]>();
  for (const link of links) {
    groups.set(link.company.public_id, [...(groups.get(link.company.public_id) ?? []), link]);
  }
  return [...groups.values()].flatMap((found) => {
    const sorted = [...found].sort(
      (a, b) => rank(a) - rank(b) || (b.linked_at ?? "").localeCompare(a.linked_at ?? ""),
    );
    const primary = sorted[0];
    if (!primary) return [];
    const lasting = sorted.filter((l) => l.state === "accepted");
    const roles = [...new Set((lasting.length ? lasting : sorted).map((l) => l.card_type))];
    return [{ primary, roles, links: sorted }];
  });
}

function OperationView({ op }: { op: Operation }) {
  const { t } = useTranslation();
  const when = useWhen();
  const period = [op.start ? when(op.start) : "", op.end ? when(op.end) : ""].filter(Boolean).join(" — ");
  return (
    <div style={{ marginBottom: 8 }}>
      <strong>{t(`cabinet.op_${op.type}`)}</strong>
      {op.vehicle ? `: ${op.vehicle}` : op.title ? `: ${op.title}` : ""}{" "}
      <span className="muted small">{t(`cabinet.state_${op.state}`, { defaultValue: op.state })}</span>
      {period ? <div className="small muted">{period}</div> : null}
      {op.issue_place || op.return_place ? (
        <div className="small muted">
          {t("cabinet.places", { from: op.issue_place || "—", to: op.return_place || "—" })}
        </div>
      ) : null}
      {op.type === "sale" ? (
        <div className="small">
          {op.quantity} · {op.amount} {op.currency}
        </div>
      ) : null}
      {op.works?.length ? (
        <ul className="small">
          {op.works.map((w, i) => (
            <li key={i}>{w.name}</li>
          ))}
        </ul>
      ) : null}
      {op.materials?.length ? (
        <ul className="small muted">
          {op.materials.map((m, i) => (
            <li key={i}>
              {m.name} — {m.quantity} {m.unit}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CompanyHistory() {
  const { t } = useTranslation();
  const when = useWhen();
  const { linkId = "" } = useParams();
  const companies = useApi<{ companies: LinkedCompany[] }>(["cabinet-companies"], "/cabinet/companies");
  const history = useApi<{ orders: HistoryOrder[] }>(
    ["cabinet-history", linkId],
    `/cabinet/companies/${linkId}/history`,
  );
  const company = companies.data?.companies.find((c) => c.link_id === linkId);
  // § 6.4.4: the person gives the fresh data of the profile to the company himself.
  const links = useQuery({
    queryKey: ["incoming-links", "/profile-links"],
    queryFn: async () => (await api<{ links: IncomingLink[] }>("/profile-links")).links,
  });
  const link = (links.data ?? []).find((l) => l.id === linkId && l.state === "accepted");
  // The person breaks the link with the company himself (customer's decision of 03.12.2026): a
  // small link, a warning and «Confirm».
  const queryClient = useQueryClient();
  const breakLink = useCommand<Record<string, never>, unknown>(`/profile-links/${linkId}/break`);
  const [breaking, setBreaking] = useState(false);
  const navigate = useNavigate();
  // The links with this company by what the person is for it; a tab opens the first of its
  // links — one that lasts before a broken one, the latest among equal.
  const ofCompany =
    groupLinks(companies.data?.companies ?? []).find((g) => g.primary.company.public_id === company?.company.public_id)?.links ?? [];
  const roleTabs = (["client", "investor", "counterparty"] as const)
    .map((role) => ({ role, links: ofCompany.filter((l) => l.card_type === role) }))
    .filter((r) => r.links.length > 0);
  return (
    <div className="page">
      {/* The way back to the list of the companies (customer's remark of 09.12.2026): always
          there — the tabs of the roles are steps of the history too. */}
      <div className="card-head">
        <IconButton icon="back" label={t("common.back")} onClick={() => navigate("/")} />
        <h1>{company?.company.display_name ?? ""}</h1>
      </div>
      <div className="cabinet-grid">
        <div className="cabinet-main">
      {/* What the person is for the company — a client, an investor, a counterparty — are tabs:
          each has its own links and its own history (customer's decision of 09.12.2026). */}
      {roleTabs.length ? (
        <div className="tabs left" data-testid="company-roles">
          {roleTabs.map((r) => (
            <button
              key={r.role}
              type="button"
              className={r.role === company?.card_type ? "active" : ""}
              onClick={() => navigate(`/companies/${r.links[0]?.link_id ?? linkId}`)}
            >
              {t(`persons.role_${r.role}`)}
            </button>
          ))}
        </div>
      ) : null}
      {company ? (
        <Card title={t("cabinet.links_title")}>
          <div data-testid="company-links">
            {(roleTabs.find((r) => r.role === company.card_type)?.links ?? []).map((l) => {
              // A link that is over shows its whole period, from — to (customer's remark of
              // 09.12.2026); one that lasts — since when.
              const text =
                l.state === "broken" && l.linked_at
                  ? t("cabinet.link_period", { from: when(l.linked_at), to: when(l.broken_at) })
                  : l.state === "broken"
                    ? t("cabinet.link_broken", { at: when(l.broken_at) })
                    : t("cabinet.linked_since", { at: when(l.linked_at) });
              return (
                <div key={l.link_id} className="small">
                  {l.link_id === linkId ? <strong>{text}</strong> : <Link to={`/companies/${l.link_id}`}>{text}</Link>}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}
      {company?.state === "broken" ? <p className="alert warn">{t("cabinet.broken_hint")}</p> : null}
      {history.isLoading ? <Loading /> : null}
      <ErrorMessage error={history.error as never} />
      {history.data?.orders.length === 0 ? (
        <p className="muted">{t(company && company.card_type !== "client" ? "cabinet.not_client_hint" : "cabinet.no_history")}</p>
      ) : null}
      {(history.data?.orders ?? []).map((o) => (
        <Card key={o.id} title={t("cabinet.order", { number: o.number })}>
          <p className="muted small">
            {when(o.created_at)} · {t(`orders.state_${o.state}`, { defaultValue: o.state })}
          </p>
          {o.operations.map((op) => (
            <OperationView key={op.id} op={op} />
          ))}
          {o.lines.length ? (
            <table className="table">
              <tbody>
                {o.lines.map((line, i) => (
                  <tr key={i}>
                    <td>
                      {t(`cabinet.source_${line.source}`)}
                      {line.name ? `: ${line.name}` : ""}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {line.amount} {line.currency}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {o.cost_changes.length ? (
            <div className="alert warn small">
              <strong>{t("cabinet.cost_changed")}</strong>
              {o.cost_changes.map((c, i) => (
                <div key={i}>
                  {when(c.at)} · {t(`cabinet.source_${c.source}`)}
                  {c.name ? `: ${c.name}` : ""} · {Number(c.difference) > 0 ? "+" : ""}
                  {c.difference} {c.currency}
                </div>
              ))}
            </div>
          ) : null}
          {o.approvals.map((a) => (
            <ClientApproval key={a.id} approval={a} linkId={linkId} />
          ))}
          {Object.entries(o.amounts).map(([currency, m]) => (
            <p key={currency} className="small">
              {t("cabinet.amounts", { charged: m.charged, paid: m.paid, to_pay: m.to_pay, currency })}
              {Number(m.overpaid) > 0 ? ` · ${t("cabinet.overpaid", { amount: m.overpaid, currency })}` : ""}
            </p>
          ))}
        </Card>
      ))}
        </div>
        {/* What the person does with the link — two plain buttons at the side, without a block
            around them: the first at the level of the tabs, over their line, the second under
            it (customer's remarks of 09.12.2026). */}
        {link || company?.state === "accepted" ? (
          <aside className="cabinet-aside" data-testid="company-actions">
            {company?.state === "accepted" ? (
              <button type="button" className="secondary small" data-testid="my-break-link" onClick={() => setBreaking(true)}>
                {t("cabinet.break")}
              </button>
            ) : null}
            {link ? <GiveFreshData base="/profile-links" link={link} modal /> : null}
          </aside>
        ) : null}
      </div>
      {company?.state === "accepted" && breaking ? (
        <Modal title={t("cabinet.break")} onClose={() => setBreaking(false)} centered>
          <div className="stack" data-testid="my-break-form">
            <p className="alert warn small">{t("cabinet.break_hint")}</p>
            <ErrorMessage error={breakLink.error} />
            <div className="actions">
              <button
                type="button"
                className="small"
                disabled={breakLink.pending}
                onClick={async () => {
                  if ((await breakLink.run({})) !== null) {
                    setBreaking(false);
                    await queryClient.invalidateQueries({ queryKey: ["cabinet-companies"] });
                    await queryClient.invalidateQueries({ queryKey: ["incoming-links"] });
                  }
                }}
              >
                {t("links.break_yes")}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function ClientApproval({
  approval,
  linkId,
}: {
  approval: HistoryOrder["approvals"][number];
  linkId: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const answer = useCommand<{ decision: string }, unknown>(`/cabinet/approvals/${approval.id}/answer`);
  async function reply(decision: string) {
    if ((await answer.run({ decision })) !== null) {
      await queryClient.invalidateQueries({ queryKey: ["cabinet-history", linkId] });
    }
  }
  return (
    <div className="small" style={{ margin: "8px 0" }}>
      {t("cabinet.added_position")}: <strong>{approval.title}</strong>{" "}
      <span className={`badge ${approval.state === "pending" ? "warn" : approval.state === "approved" ? "ok" : ""}`}>
        {t(`approvals.state_${approval.state}`)}
      </span>
      {approval.findings.map((finding, i) => (
        <div key={i} data-testid="approval-finding">
          <div className="finding-text">{t("cabinet.found", { text: finding.description })}</div>
          {finding.photos.length ? (
            <div className="media-row">
              {finding.photos.map((id) => (
                <PhotoThumb key={id} fileId={id} url={`/api/cabinet/approvals/${approval.id}/photos/${id}`} />
              ))}
            </div>
          ) : null}
        </div>
      ))}
      {approval.state === "pending" ? (
        <div className="actions">
          <button type="button" disabled={answer.pending} onClick={() => void reply("approved")}>
            {t("cabinet.approve")}
          </button>
          <button type="button" className="secondary" disabled={answer.pending} onClick={() => void reply("declined")}>
            {t("cabinet.decline_position")}
          </button>
        </div>
      ) : null}
      <ErrorMessage error={answer.error} />
    </div>
  );
}

function DocumentsList() {
  const { t } = useTranslation();
  const docs = useApi<{ documents: CabinetDocument[] }>(["cabinet-documents"], "/cabinet/documents");
  return (
    <div className="page">
      <h1>{t("cabinet.documents")}</h1>
      <Card>
        {docs.isLoading ? <Loading /> : null}
        {docs.data?.documents.length === 0 ? <p className="muted">{t("cabinet.no_documents")}</p> : null}
        {(docs.data?.documents ?? []).map((d) => (
          <Link key={d.id} className="list-link" to={`/documents/${d.id}`}>
            <span>
              <strong>
                № {d.number} {d.title}
              </strong>{" "}
              <span className="muted small">
                {d.company.display_name} · {d.document_date}
              </span>
              {d.signer ? (
                <>
                  {" "}
                  <span className={`badge ${d.signer.state === "pending" ? "warn" : d.signer.state === "signed" ? "ok" : ""}`}>
                    {t(`cabinet.signer_${d.signer.state}`)}
                  </span>
                </>
              ) : null}
            </span>
          </Link>
        ))}
      </Card>
    </div>
  );
}

function DocumentView() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const doc = useApi<{ document: CabinetDocument }>(["cabinet-document", id], `/cabinet/documents/${id}`);
  const askCode = useCommand<Record<string, never>, { sent_to: string }>(`/cabinet/documents/${id}/code`);
  const decide = useCommand<{ code: string; decision: string; comment: string }, unknown>(
    `/cabinet/documents/${id}/decide`,
  );
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [comment, setComment] = useState("");
  if (doc.isLoading) return <div className="page"><Loading /></div>;
  const d = doc.data?.document;
  if (!d) return <div className="page"><ErrorMessage error={doc.error as never} /></div>;

  async function answer(decision: "sign" | "decline") {
    if ((await decide.run({ code, decision, comment })) !== null) {
      setSentTo(null);
      setCode("");
      await queryClient.invalidateQueries({ queryKey: ["cabinet-document", id] });
      await queryClient.invalidateQueries({ queryKey: ["cabinet-documents"] });
    }
  }

  const signedPdf = (
    <div className="actions">
      <a className="button" href={`/api/cabinet/documents/${d.id}/signed-pdf`} download={signedName(d.number, d.version_number, d.signed_pdf_separate)}>
        {t(downloadKey(d.signed_pdf_separate))}
      </a>
    </div>
  );

  return (
    <div className="page">
      <h1>
        № {d.number} {d.title}
      </h1>
      <p className="muted">
        {d.company.display_name} · {d.kind || t(`documents.kind_${d.kind_code}`)} · {d.document_date}
        {d.version_number ? ` · ${t("cabinet.version", { number: d.version_number })}` : ""}
      </p>
      {/* After a break of the link the signature is not shown, the signed file stays (§ 6.6.3). */}
      {d.signed_pdf && !d.signer ? signedPdf : null}
      {d.has_file && d.file_id ? (
        <p>
          <a href={`/api/cabinet/documents/${d.id}/file`} target="_blank" rel="noreferrer">
            {d.file_name || t("cabinet.open_file")}
          </a>
        </p>
      ) : null}
      {d.content ? (
        <Card>
          <div className="document-content" dangerouslySetInnerHTML={{ __html: d.content }} />
        </Card>
      ) : null}
      {d.signer ? (
        <Card title={t("cabinet.signing")}>
          <p>
            <span className={`badge ${d.signer.state === "pending" ? "warn" : d.signer.state === "signed" ? "ok" : ""}`}>
              {t(`cabinet.signer_${d.signer.state}`)}
            </span>
          </p>
          {d.signed_pdf ? signedPdf : null}
          {d.signer.state === "pending" ? (
            sentTo ? (
              <div className="stack">
                <p className="small">{t("cabinet.code_sent", { email: sentTo })}</p>
                <Field label={t("cabinet.code")}>
                  <input value={code} inputMode="numeric" onChange={(e) => setCode(e.target.value)} />
                </Field>
                <Field label={t("cabinet.comment")}>
                  <input value={comment} onChange={(e) => setComment(e.target.value)} />
                </Field>
                <div className="actions">
                  <button type="button" disabled={!code || decide.pending} onClick={() => void answer("sign")}>
                    {t("cabinet.sign")}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!code || decide.pending}
                    onClick={() => void answer("decline")}
                  >
                    {t("cabinet.decline")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="actions">
                <button
                  type="button"
                  disabled={askCode.pending}
                  onClick={async () => {
                    const sent = await askCode.run({});
                    if (sent) setSentTo(sent.sent_to);
                  }}
                >
                  {t("cabinet.get_code")}
                </button>
              </div>
            )
          ) : null}
          <ErrorMessage error={askCode.error ?? decide.error} />
        </Card>
      ) : null}
    </div>
  );
}

function Garage() {
  const { t } = useTranslation();
  const garage = useApi<{
    vehicles: { vehicle_id: string; name: string; make: string; model: string; plate: string }[];
  }>(["cabinet-garage"], "/cabinet/garage");
  return (
    <div className="page">
      <h1>{t("cabinet.garage")}</h1>
      <Card>
        {garage.isLoading ? <Loading /> : null}
        {garage.data?.vehicles.length === 0 ? <p className="muted">{t("cabinet.no_vehicles")}</p> : null}
        {(garage.data?.vehicles ?? []).length ? (
          <table className="table">
            <thead>
              <tr>
                <th>{t("cabinet.vehicle_name")}</th>
                <th>{t("cabinet.make")}</th>
                <th>{t("cabinet.model")}</th>
                <th>{t("cabinet.plate")}</th>
              </tr>
            </thead>
            <tbody>
              {(garage.data?.vehicles ?? []).map((v) => (
                <tr key={v.vehicle_id}>
                  <td>
                    <Link to={`/garage/${v.vehicle_id}`}>{v.name}</Link>
                  </td>
                  <td>{v.make || "—"}</td>
                  <td>{v.model || "—"}</td>
                  <td>{v.plate || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <p className="muted small">{t("cabinet.garage_hint")}</p>
      </Card>
    </div>
  );
}

/** A vehicle sold to the person by a company: the ownership begins only after the person
 * confirms it (customer's decision of 09.12.2026). */
function SaleOffers() {
  const offers = useSaleOffers();
  return (
    <>
      {(offers.data?.offers ?? []).map((o) => (
        <SaleOfferCard key={o.id} offer={o} />
      ))}
    </>
  );
}

function SaleOfferCard({ offer }: { offer: SaleOffer }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const answer = useCommand<{ decision: string; comment: string }, unknown>(`/cabinet/sale-offers/${offer.id}/answer`);
  async function decide(decision: string) {
    if ((await answer.run({ decision, comment: "" })) !== null) {
      await client.invalidateQueries({ queryKey: ["cabinet-sale-offers"] });
      await client.invalidateQueries({ queryKey: ["cabinet-garage"] });
    }
  }
  return (
    <Card title={t("cabinet.sale_offer_title", { company: offer.company.display_name })}>
      <p data-testid="sale-offer">
        <strong>{offer.name}</strong>
        {offer.plate ? ` · ${offer.plate}` : ""}
        {offer.vin ? ` · ${offer.vin}` : ""}
      </p>
      <p className="muted small">{t("cabinet.sale_offer_hint")}</p>
      <ErrorMessage error={answer.error} />
      <div className="actions">
        <button type="button" disabled={answer.pending} onClick={() => void decide("accept")}>
          {t("cabinet.sale_offer_accept")}
        </button>
        <button type="button" className="secondary" disabled={answer.pending} onClick={() => void decide("reject")}>
          {t("cabinet.sale_offer_reject")}
        </button>
      </div>
    </Card>
  );
}

function Requests() {
  const { t } = useTranslation();
  return (
    <div className="page">
      <SaleOffers />
      <LinkRequests base="/profile-links" title={t("links.my_title")} hideEmpty pendingOnly />
      <OwnerRequests base="/owner-requests" title={t("owner_requests.my_title")} />
    </div>
  );
}
