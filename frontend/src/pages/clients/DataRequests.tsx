import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useApi } from "../../api/queries";
import type { DataRequest, IncomingLink, ProfileLink, SharedCompare } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Info, Modal } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { orderedFields, sharedValue } from "./ProfileLinkCard";

/** What a linked profile gave and the card does not hold yet (customer's decision of
 * 04.12.2026): the data given with the link and the fresh data given later (§ 6.4.4) are one
 * list; of each field the latest value counts. A value the card already holds — taken or simply
 * the same — is not shown, and with nothing new there is no block at all. */
export function ProfileNews({
  link,
  withUpdates,
  applicable,
  version,
  onApplied,
}: {
  link: ProfileLink;
  /** The link is in force: the fresh data given through it are looked at too. */
  withUpdates: boolean;
  applicable: string[];
  version: number;
  onApplied: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const base = `/c/${company.public_id}`;
  const key = ["data-requests", company.public_id, link.id];
  const given = useApi<{ requests: DataRequest[] }>(key, `${base}/profile-links/${link.id}/data-requests`, withUpdates);
  const apply = useCommand<{ field: string; expected_version: number; data_request_id?: string }, unknown>(
    `${base}/profile-links/${link.id}/apply`,
  );
  const latest = new Map<string, { value: unknown; found?: SharedCompare; request?: string }>();
  for (const [field, value] of Object.entries(link.shared)) latest.set(field, { value, found: link.compare[field] });
  const fresh = (withUpdates ? (given.data?.requests ?? []) : [])
    .filter((r) => Object.keys(r.shared).length)
    .sort((a, b) => (a.shared_at ?? a.created_at).localeCompare(b.shared_at ?? b.created_at));
  for (const r of fresh)
    for (const [field, value] of Object.entries(r.shared)) latest.set(field, { value, found: r.compare[field], request: r.id });
  const rows = orderedFields(Object.fromEntries([...latest].map(([field, one]) => [field, one.value])))
    .flatMap(([field]) => {
      const one = latest.get(field);
      return one ? [{ field, ...one, status: one.found?.status ?? "empty" }] : [];
    })
    .filter((row) => row.status === "empty" || row.status === "different");
  if (!rows.length) return <ErrorMessage error={apply.error} />;

  return (
    <div className="stack" data-testid="profile-news">
      <h3>
        {t("links.shared_title")} <Info text={t("links.shared_hint")} />
      </h3>
      <table className="table">
        <thead>
          <tr>
            <th />
            <th>{t("links.from_profile")}</th>
            <th>{t("links.in_card")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ field, value, found, status, request }) => (
            <tr key={field}>
              <td>{t(`links.field_${field}`)}</td>
              <td>{sharedValue(value, t)}</td>
              <td className={status === "different" ? "" : "muted"}>
                {found?.current ? sharedValue(found.current, t) : "—"}
              </td>
              <td>
                {applicable.includes(field) ? (
                  <button
                    type="button"
                    className="secondary small"
                    disabled={apply.pending}
                    onClick={async () => {
                      const body = { field, expected_version: version, ...(request ? { data_request_id: request } : {}) };
                      if ((await apply.run(body)) !== null) {
                        await queryClient.invalidateQueries({ queryKey: key });
                        await onApplied();
                      }
                    }}
                  >
                    {t(
                      status === "empty"
                        ? "links.apply"
                        : field === "email" || field === "phone"
                          ? "links.apply_add"
                          : "links.apply_replace",
                    )}
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorMessage error={apply.error} />
    </div>
  );
}

/** The holder of a profile gives its fresh data to a linked company (§ 6.4.4): a person in the
 * cabinet (`base` is `/profile-links`), a company in its interface (`/c/<CMP>/incoming-links`).
 * A button; after it — the choice of what to give. */
export function GiveFreshData({ base, link, modal = false }: { base: string; link: IncomingLink; modal?: boolean }) {
  const { t } = useTranslation();
  const offered = orderedFields(link.available).filter(([, value]) => value !== "" && value !== null);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const give = useCommand<{ fields: string[] }, unknown>(`${base}/${link.id}/give`);

  const starter = (
      <div className="actions" style={{ alignItems: "center" }}>
        <button
          type="button"
          className="secondary small"
          data-testid="give-data"
          onClick={() => {
            setDone(false);
            setOpen(true);
          }}
        >
          {t("data_requests.give_start")}
        </button>
        {done ? <span className="badge ok">{t("data_requests.given")}</span> : null}
      </div>
  );
  if (!open) return starter;
  const form = (
    <div className="stack" data-testid="give-data-form">
      {/* In a window the explanation is under the «i» beside the title (customer's remark of
          09.12.2026). */}
      {modal ? null : <p className="small">{t("data_requests.choose", { company: link.company.display_name })}</p>}
      {offered.map(([field, value]) => (
        <div key={field}>
          <label className="small give-field">
            <input
              type="checkbox"
              checked={chosen.has(field)}
              onChange={() => {
                const next = new Set(chosen);
                if (next.has(field)) next.delete(field);
                else next.add(field);
                setChosen(next);
              }}
            />
            {/* A long value goes to a line of its own, and its parts — a number, a date — are
                not torn (customer's remark of 09.12.2026). */}
            <span>
              {t(`links.field_${field}`)}:{" "}
              <span className="muted give-value">
                {sharedValue(value, t)
                  .split(" · ")
                  .map((part, i) => (
                    <span key={i}>{i ? ` · ${part}` : part}</span>
                  ))}
              </span>
            </span>
          </label>
        </div>
      ))}
      <ErrorMessage error={give.error} />
      <div className="actions">
        <button
          type="button"
          className="small"
          disabled={give.pending || chosen.size === 0}
          onClick={async () => {
            if ((await give.run({ fields: [...chosen] })) !== null) {
              setChosen(new Set());
              setOpen(false);
              setDone(true);
            }
          }}
        >
          {t("data_requests.give")}
        </button>
        {/* A window is closed by its cross or by a press beside it (customer's decision of
            10.12.2026); on a page the form has its own «Cancel». */}
        {modal ? null : (
          <button type="button" className="secondary small" onClick={() => setOpen(false)}>
            {t("common.cancel")}
          </button>
        )}
      </div>
    </div>
  );
  // Among the buttons at the side the choice opens as a window over the page.
  if (!modal) return form;
  return (
    <>
      {starter}
      <Modal
        title={t("data_requests.give_start")}
        info={t("data_requests.choose", { company: link.company.display_name })}
        onClose={() => setOpen(false)}
        centered
      >
        {form}
      </Modal>
    </>
  );
}
