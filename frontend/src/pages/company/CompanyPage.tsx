import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { Avatar } from "../../components/images";
import { Card, IconButton } from "../../components/ui";
import { SubBar } from "../../layout/SubBar";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { CompanyTabs } from "../../layout/CompanyTabs";
import { CompanyProfileForm, PublicCardWindow, useMayPublish } from "../settings/CompanyProfilePage";
import { zoneShort } from "../../time";
import { SectionSearch } from "../search/SearchPage";
import { RowSearch } from "../../components/RowSearch";

/** Tab «About» of the company (decisions of 24.10.2026 and 14.11.2026): the company's card to
 * read on the left half — name, logo and the filled profile data only (§ 3.1.5), with small
 * buttons to edit and to leave — and its locations on the right half. New location and the
 * requests to link stand in the column of actions. */
export function CompanyPage() {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const country = company.country
    ? new Intl.DisplayNames([i18n.language], { type: "region" }).of(company.country)
    : "";
  const facts: [string, string][] = [
    [t("company.legal_name"), company.legal_name],
    [t("company.country"), country ?? ""],
    [t("company.legal_form"), company.legal_form],
    ...company.identifiers.map((item): [string, string] => [item.type, item.value]),
    [t("company.legal_address"), company.legal_address],
    // Each number with whose it is; without a caption — «Phone» (decision of 14.11.2026).
    [company.phone_label || t("company.phone"), company.phone],
    ...company.extra_phones.map((item): [string, string] => [item.label || t("company.phone"), item.number]),
    [t("company.email"), company.email],
    [t("company.website"), company.website],
    // Shortly — «UTC+7»: the cities are for the choice of a zone, not for reading it.
    [t("companies.timezone"), zoneShort(company.timezone)],
  ];
  // Only what is filled: no dashes for empty fields (decision of 14.11.2026).
  const filled = facts.filter(([, value]) => value);
  // The search of the section (customer's decision of 13.12.2026): by what a row shows.
  const [q, setQ] = useState("");
  const mayLinks = can("company.link.answer");
  // The public card is put together in a window of its own (customer's decision of 31.12.2026).
  const mayPublish = useMayPublish();
  const [publishing, setPublishing] = useState(false);
  return (
    <div className="page full">
      <CompanyTabs
        current="about"
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      {/* The name and the id of the company stand in the line under the tabs (customer's remark
          of 23.12.2026); the buttons of the page — at its right end, as on every tab, with no
          plus. */}
      <SubBar
        main={
          <div className="bar-title">
            <h1>{company.display_name}</h1>
            <span className="muted">{company.public_id}</span>
            {/* The pencil by the name opens the fields of the card to change, in the card itself
                (customer's remark of 29.12.2026). */}
            {can("company.settings") && !editing ? (
              <IconButton icon="edit" label={t("common.edit")} onClick={() => setEditing(true)} />
            ) : null}
          </div>
        }
        end={
          <>
            {/* While the card is being changed the line holds nothing else: neither the requests
                nor the change of the company (customer's remark of 31.12.2026). */}
            {mayLinks && !editing ? (
              <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
                <Link className="button secondary" to={companyPath(company, "/link-requests")}>
                  {t("links.incoming_title")}
                </Link>
              </div>
            ) : null}
            {publishing ? <PublicCardWindow key={company.version} onClose={() => setPublishing(false)} /> : null}
            {/* The icon of the exit returns to «My companies» (decision of 24.10.2026); its name,
                shown on hover, is «Change the company» (customer's remark of 29.12.2026). */}
            {editing ? null : <IconButton icon="exit" label={t("company.switch")} tip onClick={() => navigate("/companies")} />}
          </>
        }
      />
      <RowSearch q={q}>
      {company.setup_completed_at === null && can("company.settings") ? (
        <div className="alert warn">
          {t("company.setup_not_completed")}{" "}
          <Link to={companyPath(company, "/setup")}>{t("nav.setup")}</Link>
        </div>
      ) : null}
      <div>
        <div>
          {/* The card is as wide as the page (customer's remark of 29.12.2026) and holds what is
              known of the company: its description, the filled fields and, at the right, its
              logo, large. The name and the id are in the line above. With the pencil the card
              becomes the form of all the fields of the company. */}
          <Card>
            {editing ? (
              <CompanyProfileForm
                withRequisites
                onClose={() => setEditing(false)}
                // The card others find the company by is put together from here, beside «Save»
                // and «Cancel» (customer's remark of 31.12.2026).
                beside={
                  mayPublish ? (
                    <button type="button" className="secondary" onClick={() => setPublishing(true)}>
                      {t("company.public_card")}
                    </button>
                  ) : null
                }
              />
            ) : (
              <div className="company-card">
                <div className="company-facts">
                  {company.description ? <p>{company.description}</p> : null}
                  {filled.length ? (
                    // The card reads as its form does: two facts in a line, a caption above each,
                    // in the order of the fields (customer's remark of 30.12.2026).
                    <dl className="facts facts-view">
                      {filled.map(([label, value], index) => (
                        <div key={index}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </div>
                {company.logo ? <Avatar file={company.logo} name={company.display_name} size={320} square /> : null}
              </div>
            )}
          </Card>
        </div>
      </div>
      </RowSearch>
    </div>
  );
}
