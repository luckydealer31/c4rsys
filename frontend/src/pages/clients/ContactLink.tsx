import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ClientContact } from "../../api/types";
import { contactLabel } from "./ContactsEditor";

const digits = (value: string) => value.replace(/\D/g, "");

/** Where a press on a contact leads (customer's remarks of 03.12.2026): an email opens the mail
 * program of the device, a messenger — the chat with the person, in the application or in the
 * browser, wherever the messenger gives an address for it. A contact with no such address is
 * copied by the press. */
export function contactHref(c: ClientContact): string | null {
  const value = c.value.trim();
  if (c.kind === "email") return value ? `mailto:${value}` : null;
  if (c.kind !== "messenger") return null;
  const number = digits(value).length >= 5 && /^[+\d\s()-]+$/.test(value) ? digits(value) : "";
  // A nickname: letters, digits, «_», «.», «-»; may begin with «@».
  const nick = /^@?[A-Za-z][\w.-]{2,}$/.test(value) ? value.replace(/^@/, "") : "";
  switch (c.messenger) {
    case "whatsapp":
      return number ? `https://wa.me/${number}` : null;
    case "telegram":
      return nick ? `https://t.me/${nick}` : number ? `https://t.me/+${number}` : null;
    case "viber":
      return number ? `viber://chat?number=%2B${number}` : null;
    case "signal":
      return number ? `https://signal.me/#p/+${number}` : null;
    case "line":
      // LINE opens a person by the LINE ID only.
      return nick ? `https://line.me/R/ti/p/~${nick}` : null;
    case "zalo":
      return number ? `https://zalo.me/${number}` : null;
    case "facebook_messenger":
      return nick ? `https://m.me/${nick}` : null;
    default:
      // WeChat and KakaoTalk give no address that opens a person by a number or a nickname.
      return null;
  }
}

/** A finger, not a mouse: the device is most likely a phone and can call. */
const canCall = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

/** A contact as it is shown. A link where there is somewhere to lead; a phone on a phone is
 * pressed to call — the device itself offers what to do with the number; anything else is
 * copied by the press, to be passed on (customer's remarks of 03.12.2026). */
export function ContactLink({ contact }: { contact: ClientContact }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const label = contactLabel(t, contact);
  const href = contact.kind === "phone" ? (canCall() ? `tel:${contact.value.replace(/[^+\d]/g, "")}` : null) : contactHref(contact);
  if (href) {
    const sameTab = contact.kind === "email" || contact.kind === "phone";
    return (
      <a
        className="contact-link"
        href={href}
        title={`${t(contact.kind === "phone" ? "clients.contact_call" : "clients.contact_open")}: ${label}`}
        {...(sameTab ? {} : { target: "_blank", rel: "noopener noreferrer" })}
        onClick={
          contact.kind === "email"
            ? () => {
                // The mail program of the device takes the press — the page loses the keyboard
                // then. Where no program does, the address is copied, as a phone is, and the
                // press says so (customer's decision of 31.12.2026).
                let taken = false;
                const mark = () => {
                  taken = true;
                };
                window.addEventListener("blur", mark, { once: true });
                document.addEventListener("visibilitychange", mark, { once: true });
                window.setTimeout(() => {
                  window.removeEventListener("blur", mark);
                  document.removeEventListener("visibilitychange", mark);
                  if (taken) return;
                  void navigator.clipboard?.writeText(contact.value);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }, 600);
              }
            : undefined
        }
      >
        {copied ? t("persons.copied") : contact.value}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="contact-link contact-copy"
      title={`${t("clients.contact_copy")}: ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(contact.value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? t("persons.copied") : contact.value}
    </button>
  );
}

const ORDER = { phone: 0, messenger: 1, email: 2 };

/** The contacts of a row of a list: the phones first, then the messengers, then the emails
 * (customer's remark of 03.12.2026). */
export function ContactsCell({ contacts }: { contacts: ClientContact[] }) {
  const sorted = [...contacts].sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  return (
    <>
      {sorted.map((c, index) => (
        <Fragment key={`${c.kind}${c.messenger ?? ""}${c.value}`}>
          {index ? ", " : ""}
          <ContactLink contact={c} />
        </Fragment>
      ))}
    </>
  );
}
