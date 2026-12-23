import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { Icon } from "../../components/icons";
import { Avatar } from "../../components/images";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { Card, Modal } from "../../components/ui";
import { SubBar } from "../../layout/SubBar";
import { useDismiss } from "../../components/useDismiss";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { CompanyTabs } from "../../layout/CompanyTabs";
import { CompanyProfileForm } from "../settings/CompanyProfilePage";
import { CreateLocationForm, LocationsEditor } from "../settings/LocationsPage";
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
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRoot = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismiss(menu, closeMenu, menuRoot);
  const country = company.country
    ? new Intl.DisplayNames([i18n.language], { type: "region" }).of(company.country)
    : "";
  const facts: [string, string][] = [
    [t("company.legal_name"), company.legal_name],
    [t("company.legal_form"), company.legal_form],
    [t("company.country"), country ?? ""],
    ...company.identifiers.map((item): [string, string] => [item.type, item.value]),
    [t("company.legal_address"), company.legal_address],
    [t("company.actual_address"), company.actual_address],
    // Each number with whose it is; without a caption — «Phone» (decision of 14.11.2026).
    [company.phone_label || t("company.phone"), company.phone],
    ...company.extra_phones.map((item): [string, string] => [item.label || t("company.phone"), item.number]),
    [t("company.email"), company.email],
    [t("company.website"), company.website],
    // Shortly — «UTC+7»: the cities are for the choice of a zone, not for reading it.
    [t("companies.timezone"), zoneShort(company.timezone)],
    [t("companies.main_currency"), company.main_currency ?? ""],
  ];
  // Only what is filled: no dashes for empty fields (decision of 14.11.2026).
  const filled = facts.filter(([, value]) => value);
  // The search of the section (customer's decision of 13.12.2026): by what a row shows.
  const [q, setQ] = useState("");
  const mayAdd = can("location.create");
  const mayLinks = can("company.link.answer");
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
      {/* The buttons of the page stand at the right end of the line under the tabs, as on every
          tab, with no plus (customer's remarks of 23.12.2026). */}
      <SubBar
        end={mayAdd || mayLinks ? (
          <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
            {mayAdd ? (
              <button type="button" className="secondary" onClick={() => setAdding(true)}>
                {t("locations.create_title")}
              </button>
            ) : null}
            {mayLinks ? (
              <Link className="button secondary" to={companyPath(company, "/link-requests")}>
                {t("links.incoming_title")}
              </Link>
            ) : null}
          </div>
        ) : null}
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
          {/* With a logo the card is wide and the logo takes its right part; without one the
              card is narrower (decision of 14.11.2026). */}
          <div style={{ maxWidth: company.logo ? 1000 : 640 }}>
            <Card>
              <div style={{ display: "flex", gap: 20, alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="profile-head">
                    {company.logo ? null : <Avatar file={null} name={company.display_name} size={72} square />}
                    <div>
                      <h1 style={{ margin: 0 }}>{company.display_name}</h1>
                      <div className="muted">{company.public_id}</div>
                    </div>
                  </div>
                  {company.description ? <p>{company.description}</p> : null}
                  {filled.length ? (
                    <dl className="facts" style={{ marginTop: 16 }}>
                      {filled.map(([label, value], index) => (
                        <div key={index} style={{ display: "contents" }}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </div>
                {company.logo ? <Avatar file={company.logo} name={company.display_name} size={220} square /> : null}
                {/* Three dots, one above another, in the right corner of the card, to the right
                    of the logo: they open «Edit» and «Leave the company» (customer's decisions
                    of 04.12.2026). «Edit» opens the data of the company in a window; leaving
                    returns to «My companies» (decision of 24.10.2026). */}
                <div className="row-menu card-corner" ref={menuRoot} data-testid="company-menu">
                  <button
                    type="button"
                    className="row-menu-button upright"
                    aria-label={t("vehicles.actions_title")}
                    title={t("vehicles.actions_title")}
                    aria-expanded={menu}
                    aria-haspopup="true"
                    onClick={() => setMenu(!menu)}
                  >
                    <MotionIcon name="more" size={18} />
                  </button>
                  {menu ? (
                    <div className="popup row-menu-pop" role="menu">
                      {can("company.settings") ? (
                        <button
                          type="button"
                          role="menuitem"
                          className="menu-row"
                          onClick={() => {
                            setMenu(false);
                            setEditing(true);
                          }}
                        >
                          <Icon name="edit" size={18} /> {t("common.edit")}
                        </button>
                      ) : null}
                      <button type="button" role="menuitem" className="menu-row" onClick={() => navigate("/companies")}>
                        <Icon name="exit" size={18} /> {t("company.leave")}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </Card>
          </div>
          {/* The locations go below the card, one after another. */}
          <h2>{t("settings.locations")}</h2>
          <LocationsEditor creation={false} />
        </div>
      </div>
      {editing ? (
        <Modal wide title={t("company.edit_title")} onClose={() => setEditing(false)}>
          <CompanyProfileForm withRequisites onClose={() => setEditing(false)} />
        </Modal>
      ) : null}
      {adding ? (
        <Modal wide title={t("locations.create_title")} onClose={() => setAdding(false)}>
          <CreateLocationForm bare onDone={() => setAdding(false)} />
        </Modal>
      ) : null}
      </RowSearch>
    </div>
  );
}
