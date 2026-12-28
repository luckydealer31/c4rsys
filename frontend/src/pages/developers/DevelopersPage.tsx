import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import { ErrorMessage, Loading } from "../../components/ui";
import { useDataReference } from "../company/appData";

const PARAMS = ["fields", "limit", "after", "updated_since", "state"] as const;

const written = (value: unknown) =>
  value === null || value === "" ? "" : typeof value === "string" ? value : JSON.stringify(value);

/** The reference for the developers of companies' own applications (§ 25.7.5; customer's decision
 * of 28.12.2026: open to everybody by a link). The codes come from the server — from the same list
 * its answers are made of — so the page cannot tell of a code that is not there. */
export function DevelopersPage() {
  const { t } = useTranslation();
  const reference = useDataReference();
  const base = `${window.location.origin}/api/v1`;
  const data = reference.data;
  const clients = data?.sections.find((section) => section.name === "clients");
  const sample = Object.fromEntries(
    (clients?.codes ?? [])
      .filter((one) => ["client.id", "client.full_name", "client.phone"].includes(one.code))
      .map((one) => [one.code, one.example]),
  );
  return (
    <main className="developers">
      <h1>{t("developers.title")}</h1>
      <p>{t("developers.lead")}</p>
      {reference.isLoading ? <Loading /> : null}
      <ErrorMessage error={reference.error as ApiError | null} />
      {data ? (
        <>
          <h2>{t("developers.start")}</h2>
          <ol>
            <li>{t("developers.step_1")}</li>
            <li>{t("developers.step_2")}</li>
            <li>{t("developers.step_3")}</li>
          </ol>
          <p>
            <strong>{t("developers.secret")}</strong>
          </p>

          <h2>{t("developers.example")}</h2>
          <pre tabIndex={0}>
            {`curl "${base}/clients?limit=1&fields=client.full_name,client.phone" \\\n  -H "Authorization: Bearer c4r_…"`}
          </pre>
          <h3>{t("developers.answer")}</h3>
          <pre tabIndex={0}>{JSON.stringify({ items: [sample], next: sample["client.id"] }, null, 2)}</pre>

          <h2>{t("developers.addresses")}</h2>
          <dl>
            {(
              [
                ["/me", "at_me"],
                ["/clients", "at_list"],
                ["/clients/<client.id>", "at_one"],
              ] as const
            ).map(([path, key]) => (
              <div key={path}>
                <dt>
                  <code>GET {`/api/v1${path}`}</code>
                </dt>
                <dd>{t(`developers.${key}`)}</dd>
              </div>
            ))}
          </dl>

          <h2>{t("developers.params")}</h2>
          <dl>
            {PARAMS.map((name) => (
              <div key={name}>
                <dt>
                  <code>{name}</code>
                </dt>
                <dd>{t(`developers.param_${name}`, { max: data.page.max, default: data.page.default })}</dd>
              </div>
            ))}
          </dl>

          <h2>{t("developers.errors")}</h2>
          <dl>
            {(
              [
                ["400", "error_400"],
                ["401 API_KEY_INVALID", "error_401"],
                ["403 API_APP_OFF", "error_403_off"],
                ["403 API_DATA_CLOSED", "error_403_data"],
                ["404 NOT_FOUND", "error_404"],
                ["429 API_TOO_MANY_REQUESTS", "error_429"],
              ] as const
            ).map(([code, key]) => (
              <div key={key}>
                <dt>
                  <code>{code}</code>
                </dt>
                <dd>{t(`developers.${key}`, { count: data.requests_an_hour })}</dd>
              </div>
            ))}
          </dl>

          <h2>{t("developers.codes")}</h2>
          <p>{t("developers.codes_about")}</p>
          <nav className="developers-sections" aria-label={t("developers.codes")}>
            {data.sections.map((section) => (
              <a key={section.name} href={`#${section.name}`}>
                {t(`app_data.${section.data}`)}
              </a>
            ))}
          </nav>
          {data.sections.map((section) => (
            <Fragment key={section.name}>
              <h3 id={section.name}>{t(`app_data.${section.data}`)}</h3>
              <p>
                <code>GET {`/api/v1/${section.name}`}</code>
              </p>
              <div className="table-scroll" tabIndex={0}>
                <table className="code-table">
                  <thead>
                    <tr>
                      <th>{t("developers.code")}</th>
                      <th>{t("developers.meaning")}</th>
                      <th>{t("developers.type")}</th>
                      <th>{t("developers.sample")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {section.codes.map((one) => (
                      <tr key={one.code}>
                        <td>
                          <code>{one.code}</code>
                        </td>
                        <td>
                          {t(`api_codes.${one.code.replaceAll(".", "__")}`)}
                          {one.within ? (
                            <div className="muted small">{t("developers.within", { code: one.within })}</div>
                          ) : null}
                          {one.group === "documents" || one.group === "money" ? (
                            <div className="muted small">{t("developers.apart")}</div>
                          ) : null}
                          {one.values.length ? (
                            <div className="muted small">
                              {t("developers.values", { values: one.values.join(", ") })}
                            </div>
                          ) : null}
                        </td>
                        <td>{t(`developers.type_${one.type}`)}</td>
                        <td>
                          <code>{written(one.example)}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Fragment>
          ))}
        </>
      ) : null}
    </main>
  );
}
