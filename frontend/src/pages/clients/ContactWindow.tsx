import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { CardFrame } from "../../components/cardFrame";
import { LinkWindows } from "../../components/CardWindow";
import { Modal } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { EmployeePage } from "../settings/EmployeesPage";
import { ClientPage } from "./ClientsPage";
import { CounterpartyPage } from "./Counterparties";

/** The card of a contact in the path of a link: of a client, or of a counterparty, an investor
 * or an employee — then with the word of its list before the ID. */
const CONTACT_CARD = /\/clients\/((?:counterparties\/|investors\/|employees\/)?[0-9a-f]{8}-[0-9a-f-]{27})$/;

/** A link to the card of a contact, wherever it stands in the company — a list of the contacts,
 * a rental, an order — opens the card in a window over the page it is pressed on, or leads to
 * the page of the card, as the profile is set (customer's decisions of 31.12.2026). */
export function ContactWindows({ children }: { children: ReactNode }) {
  return (
    <LinkWindows pattern={CONTACT_CARD} render={(card, onClose, _start, asked) => <ContactWindow key={card} card={card} asked={asked} onClose={onClose} />}>
      {children}
    </LinkWindows>
  );
}

/** The card of a contact in a window: the page of the card itself, with its tabs, its name under
 * the title of the window. A role switched inside opens the other card in the same window. The
 * sign beside the title leads to the page of the card (the agent's proposal, not confirmed). */
function ContactWindow({ card, asked, onClose }: { card: string; asked: string; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const [shown, setShown] = useState({ card, asked });
  const open = useCallback((path: string) => {
    const url = new URL(path, window.location.origin);
    const found = CONTACT_CARD.exec(url.pathname);
    if (found?.[1]) setShown({ card: found[1], asked: url.search });
  }, []);
  const [list, id] = shown.card.includes("/") ? shown.card.split("/") : ["clients", shown.card];
  const title =
    list === "employees" ? t("employees.name") : t(`persons.role_${list === "counterparties" ? "counterparty" : list === "investors" ? "investor" : "client"}`);
  return (
    // The window is named by the card itself: its name, the sign of its page right after the
    // name, the tags at the right; who it is — a client, a counterparty — is said by the switch
    // of the roles in the line of the tabs, so the word is not drawn above the name (customer's
    // remark of 02.01.2027).
    <Modal wide quietTitle title={title} onClose={onClose}>
      <div className="card-in-window" data-testid="contact-window">
        <CardFrame key={shown.card} id={id ?? ""} asked={shown.asked} open={open} close={onClose} page={companyPath(company, `/clients/${shown.card}`)}>
          {list === "employees" ? <EmployeePage /> : list === "clients" ? <ClientPage /> : <CounterpartyPage list={list === "investors" ? "investor" : "counterparty"} />}
        </CardFrame>
      </div>
    </Modal>
  );
}
