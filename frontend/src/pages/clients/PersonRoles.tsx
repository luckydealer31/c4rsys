import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { useApi } from "../../api/queries";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Info, Modal } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { cardPath, type CardType } from "./cardLists";

type Role = { role: CardType; id: string; state: string; current: boolean; comment: string };
type Offered = { role: CardType; id: string; name: string; matched: string[] };
type Roles = {
  roles: Role[];
  hidden: number;
  can_add: CardType[];
  may_join: boolean;
  offered: Offered[];
  employee: { id: string } | null;
};

/** The tab a card opens on, from a list and by the switch of the roles alike: «Data»
 * (customer's decision of 02.12.2026). */
const FIRST = "main";
const ORDER: CardType[] = ["client", "investor", "counterparty"];

function useRoles(cardType: CardType, id: string) {
  const company = useCompany();
  return useApi<Roles>(
    ["person-roles", company.public_id, cardType, id],
    `/c/${company.public_id}/persons?card_type=${cardType}&card_id=${id}`,
  );
}

/** The tabs every role has under the same name: a change of the role keeps such a tab. */
const SHARED = ["main", "settings"];

/** The page of a person or a company is one (customer's decisions of 28.11 and 02.12.2026): the
 * role — a client, an investor, a counterparty — is chosen by a switch at the right of the
 * tabs, and the tabs are those of the chosen role; «Data» are the same in every role. With one
 * role there is no switch. Another role opens its card in place. */
export function RoleSwitch({ cardType, id, tab }: { cardType: CardType; id: string; tab: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const found = useRoles(cardType, id);
  const roles = found.data?.roles ?? [];
  const shown = ORDER.flatMap((role) => roles.filter((r) => r.role === role));
  // The same person as an employee is one more position of the switch, for whoever sees the
  // cards of the employees (customer's decision of 02.12.2026) — not a link of its own.
  const employee = found.data?.employee ?? null;
  if (shown.length + (employee ? 1 : 0) < 2) return null;
  return (
    <div className="segmented role-switch" role="group" aria-label={t("persons.role_switch")} data-testid="role-switch">
      {shown.map((r) => (
        <button
          key={r.role}
          type="button"
          aria-pressed={r.role === cardType}
          onClick={() => {
            if (r.role === cardType) return;
            const next = SHARED.includes(tab) ? tab : FIRST;
            navigate(`${companyPath(company, cardPath(r.role, r.id))}?tab=${next}`, { replace: true });
          }}
        >
          {t(`persons.role_${r.role}`) + (r.state === "archived" ? ` (${t("persons.archived")})` : "")}
        </button>
      ))}
      {employee ? (
        <button
          type="button"
          aria-pressed={false}
          onClick={() =>
            navigate(`${companyPath(company, `/clients/employees/${employee.id}`)}?tab=${SHARED.includes(tab) ? tab : FIRST}`, {
              replace: true,
            })
          }
        >
          {t("persons.role_employee")}
        </button>
      ) : null}
    </div>
  );
}

/** One person or company behind the cards of its roles (customer's decisions of 28.11.2026): a
 * client, an investor and a counterparty are one being. The line shows the roles — each opens
 * its card —, the same person as an employee, the comments of the other roles, and lets add a
 * role or say that another card is of the same being. */
export function PersonRoles({
  cardType,
  id,
  part,
}: {
  cardType: CardType;
  id: string;
  /** «notes» — on «Main»: the employee and the comments of the other roles; «links» — in the
   * settings of the role: a new role and the link with another card (decision of 02.12.2026). */
  part: "notes" | "links";
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const client = useQueryClient();
  const found = useRoles(cardType, id);
  const add = useCommand<Record<string, unknown>, { role: CardType; id: string }>(`/c/${company.public_id}/persons/add-role`);
  const join = useCommand<Record<string, unknown>, Roles>(`/c/${company.public_id}/persons/join`);
  const leave = useCommand<Record<string, unknown>, Roles>(`/c/${company.public_id}/persons/leave`);
  const [joining, setJoining] = useState(false);
  const data = found.data;
  if (!data) return null;
  const here = { card_type: cardType, card_id: id };
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: ["person-roles", company.public_id] });
    await client.invalidateQueries({ queryKey: ["tag-links", company.public_id] });
  };
  const others = data.roles.filter((r) => !r.current);
  const several = data.roles.length + data.hidden > 1;
  const notes = part === "notes";
  // Nothing to say and nothing to do: no line.
  if (notes ? !data.hidden && !others.some((r) => r.comment) : !data.can_add.length && !data.may_join) return null;
  return (
    <div className="person-roles" data-testid={notes ? "person-notes" : "person-roles"}>
      {notes && data.hidden ? <span className="muted small">{t("persons.hidden", { count: data.hidden })}</span> : null}
      {(notes ? [] : data.can_add).map((role) => (
        <button
          key={role}
          type="button"
          className="secondary small-button"
          disabled={add.pending}
          onClick={async () => {
            const made = await add.run({ ...here, role });
            if (made !== null) {
              await refresh();
              navigate(companyPath(company, cardPath(made.role, made.id)));
            }
          }}
        >
          + {t(`persons.role_${role}`)}
        </button>
      ))}
      {!notes && data.may_join ? (
        <button type="button" className="secondary small-button" onClick={() => setJoining(true)}>
          {t("persons.join")}
        </button>
      ) : null}
      {notes ? null : <Info text={t("persons.hint")} />}
      <ErrorMessage error={add.error} />
      {others
        .filter((r) => notes && r.comment)
        .map((r) => (
          <p key={r.role} className="small person-comment">
            <span className="muted">
              {t("persons.comment_of", { role: t(`persons.role_${r.role}`) })}:
            </span>{" "}
            {r.comment}
          </p>
        ))}
      {joining ? (
        <Modal title={t("persons.join")} onClose={() => setJoining(false)}>
          <p className="muted small">{t("persons.join_hint")}</p>
          {data.offered.length === 0 ? <p>{t("persons.join_none")}</p> : null}
          {data.offered.map((o) => (
            <div key={`${o.role}:${o.id}`} className="row-actions" style={{ justifyContent: "flex-start" }}>
              <span>
                {t(`persons.role_${o.role}`)}: <Link to={companyPath(company, cardPath(o.role, o.id))}>{o.name}</Link>{" "}
                <span className="muted small">({o.matched.map((m) => t(`clients.matched_${m}`)).join(", ")})</span>
              </span>
              <button
                type="button"
                className="secondary small-button"
                disabled={join.pending}
                onClick={async () => {
                  if ((await join.run({ ...here, other_type: o.role, other_id: o.id })) !== null) {
                    setJoining(false);
                    await refresh();
                  }
                }}
              >
                {t("persons.join_this")}
              </button>
            </div>
          ))}
          <ErrorMessage error={join.error ?? leave.error} />
          {several ? (
            <div className="actions">
              <button
                type="button"
                className="secondary small-button"
                disabled={leave.pending}
                onClick={async () => {
                  if ((await leave.run(here)) !== null) {
                    setJoining(false);
                    await refresh();
                  }
                }}
              >
                {t("persons.leave")}
              </button>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}

/** The card of an employee: the switch of the roles of the same person — his cards as a client,
 * an investor or a counterparty open in place (customer's decision of 02.12.2026). With no such
 * card there is no switch. */
export function EmployeeRoles({ employmentId, tab }: { employmentId: string; tab: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const found = useApi<{ cards: { role: CardType; id: string; name: string }[] }>(
    ["person-of-employee", company.public_id, employmentId],
    `/c/${company.public_id}/persons/of-employee/${employmentId}`,
  );
  const cards = ORDER.flatMap((role) => (found.data?.cards ?? []).filter((c) => c.role === role));
  if (!cards.length) return null;
  return (
    <div className="segmented role-switch" role="group" aria-label={t("persons.role_switch")} data-testid="role-switch">
      {cards.map((c) => (
        <button
          key={`${c.role}:${c.id}`}
          type="button"
          aria-pressed={false}
          onClick={() =>
            navigate(`${companyPath(company, cardPath(c.role, c.id))}?tab=${SHARED.includes(tab) ? tab : FIRST}`, {
              replace: true,
            })
          }
        >
          {t(`persons.role_${c.role}`)}
        </button>
      ))}
      <button type="button" aria-pressed>
        {t("persons.role_employee")}
      </button>
    </div>
  );
}
