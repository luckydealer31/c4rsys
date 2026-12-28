import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { framed } from "../../apps";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { useMayOwnApps } from "./OwnApps";

/** The page of a company's own application, shown inside c4rsys (§ 25.7.4, customer's decisions
 * of 28.12.2026). It is a page of another site in a frame of its own: it sees nothing of c4rsys,
 * is told nothing — not even the address it is opened from — and cannot lead the window away.
 * Some sites forbid to be shown inside others, and the browser does not tell of it: the link to
 * open the page by itself always stands above. */
export function OwnAppPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const company = useCompany();
  const may = useMayOwnApps();
  const app = (company.own_apps ?? []).find((one) => one.id === id && one.enabled);
  const address = app ? framed(app.url, window.location.origin) : null;
  if (!app || !address) {
    return (
      <div className="page">
        <p className="muted">{t("own_apps.not_on")}</p>
        {may ? <Link to={companyPath(company, "/company/apps")}>{t("own_apps.to_catalog")}</Link> : null}
      </div>
    );
  }
  return (
    <div className="own-app">
      <div className="own-app-bar">
        <h1>{app.name}</h1>
        <a href={address} target="_blank" rel="noopener noreferrer">
          {t("own_apps.new_tab")}
        </a>
      </div>
      <iframe
        // Another application is another frame, not a step in the history of this one.
        key={`${app.id} ${address}`}
        title={app.name}
        src={address}
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
