import { useTranslation } from "react-i18next";

import type { ClientContact, DriverLicense } from "../../api/types";
import { dayFormat } from "../../components/PeriodControl";
import { ContactsCell } from "./ContactLink";

/** What a list of contacts shows after the name (customer's decision of 31.12.2026): the birth
 * date, the registration address, the e-mail and the phone as columns of their own, and the
 * driving licence — its number, until when it is valid and its categories. A company has no
 * birth date and no licence: those cells are empty. */
export type ListedCard = {
  kind: "person" | "company";
  birth_date: string | null;
  registration_address: string;
  legal_address: string;
  contacts: ClientContact[];
  driver_license: DriverLicense | null;
};

function useDay() {
  const { i18n } = useTranslation();
  const { format } = dayFormat(i18n.language);
  return (day: string | null | undefined) => {
    const at = day ? Date.parse(`${day.slice(0, 10)}T00:00:00Z`) : NaN;
    return Number.isNaN(at) ? "" : format.format(at);
  };
}

/** The headings of these columns, after the name. The other contacts (the messengers) keep a
 * column for whoever wants it. */
export function CardHeads() {
  const { t } = useTranslation();
  return (
    <>
      <th data-col="birth">{t("clients.birth_date")}</th>
      <th data-col="address">{t("cards.field_registration_address")}</th>
      <th data-col="email">{t("cards.column_email")}</th>
      <th data-col="phone">{t("clients.phone")}</th>
      <th data-col="license">{t("cards.column_license")}</th>
      <th data-col="contacts" data-off="">
        {t("cards.column_contacts")}
      </th>
    </>
  );
}

export function CardCells({ card }: { card: ListedCard }) {
  const { t } = useTranslation();
  const day = useDay();
  const person = card.kind === "person";
  const of = (kind: "email" | "phone") => card.contacts.filter((contact) => contact.kind === kind);
  const license = person ? card.driver_license : null;
  const until = license?.expires_on ? `${t("cards.valid_to")} ${day(license.expires_on)}` : "";
  const more = [until, (license?.categories ?? []).join(", ")].filter(Boolean).join(" · ");
  return (
    <>
      <td data-label={t("clients.birth_date")}>{person ? day(card.birth_date) || null : null}</td>
      <td data-label={t("cards.field_registration_address")}>
        {(person ? card.registration_address : card.legal_address) || null}
      </td>
      <td data-label={t("cards.column_email")}>
        <ContactsCell contacts={of("email")} />
      </td>
      <td data-label={t("clients.phone")}>
        <ContactsCell contacts={of("phone")} />
      </td>
      <td data-label={t("cards.column_license")}>
        {license?.number || null}
        {more ? <div className="muted small">{more}</div> : null}
      </td>
      <td className="small muted" data-label={t("cards.column_contacts")}>
        <ContactsCell contacts={card.contacts.filter((contact) => contact.kind !== "email" && contact.kind !== "phone")} />
      </td>
    </>
  );
}
