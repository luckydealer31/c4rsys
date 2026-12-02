import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { useApi } from "../../api/queries";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Info, Modal } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { SectionTabs } from "../../layout/SectionTabs";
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

/** The first tab of a role, after the common «Main». */
const FIRST: Record<CardType, string> = { client: "finance", investor: "vehicles", counterparty: "finance" };
const ORDER: CardType[] = ["client", "investor", "counterparty"];

function useRoles(cardType: CardType, id: string) {
  const company = useCompany();
  return useApi<Roles>(
    ["person-roles", company.public_id, cardType, id],
    `/c/${company.public_id}/persons?card_type=${cardType}&card_id=${id}`,
  );
}

/** The page of a person or a company is one (customer's decision of 28.11.2026): the common data
 * stand on «Main», and every role — a client, an investor, a counterparty — is a tab with its
 * own tabs under it. A tab of another role opens the card of that role in place. */
export function PersonTabs({
  cardType,
  id,
  main,
  onMain,
  onOwn,
}: {
  cardType: CardType;
  id: string;
  /** «Main» is open: the common data. */
  main: boolean;
  onMain: () => void;
  /** The tab of the role of this card is chosen. */
  onOwn: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const found = useRoles(cardType, id);
  const roles = found.data?.roles ?? [{ role: cardType, id, state: "active", current: true, comment: "" }];
  const shown = ORDER.flatMap((role) => roles.filter((r) => r.role === role));
  const tabs = [
    { key: "main", text: t("cards.tab_main") },
    ...shown.map((r) => ({
      key: r.role as string,
      text: t(`persons.role_${r.role}`) + (r.state === "archived" ? ` (${t("persons.archived")})` : ""),
    })),
  ];
  return (
    <SectionTabs
      section="person_card"
      current={main ? "main" : cardType}
      tabs={tabs}
      onSelect={(key) => {
        if (key === "main") return onMain();
        if (key === cardType) return onOwn();
        const other = shown.find((r) => r.role === key);
        if (other) navigate(`${companyPath(company, cardPath(other.role, other.id))}?tab=${FIRST[other.role]}`, { replace: true });
      }}
      style={{ flex: 1 }}
    />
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
  if (notes ? !data.employee && !data.hidden && !others.some((r) => r.comment) : !data.can_add.length && !data.may_join) return null;
  return (
    <div className="person-roles" data-testid={notes ? "person-notes" : "person-roles"}>
      {notes && data.employee ? (
        <Link className="badge link" to={companyPath(company, `/clients/employees/${data.employee.id}`)}>
          {t("persons.role_employee")}
        </Link>
      ) : null}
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

/** The cards of an employee as a client, an investor or a counterparty: he is one person. */
export function EmployeeCards({ employmentId }: { employmentId: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const found = useApi<{ cards: { role: CardType; id: string; name: string }[] }>(
    ["person-of-employee", company.public_id, employmentId],
    `/c/${company.public_id}/persons/of-employee/${employmentId}`,
  );
  const cards = found.data?.cards ?? [];
  if (!cards.length) return null;
  return (
    <p className="small" data-testid="employee-cards">
      <span className="muted">{t("persons.also")}: </span>
      {cards.map((c, i) => (
        <span key={`${c.role}:${c.id}`}>
          {i ? ", " : ""}
          <Link to={companyPath(company, cardPath(c.role, c.id))}>{t(`persons.role_${c.role}`)}</Link>
        </span>
      ))}
    </p>
  );
}
