import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { JournalEntry, OwnApp } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Loading } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { deviceTimeZone, formatMoment } from "../../time";

/** The key by which the program of an application reads the data marked for it (§ 25.7.5,
 * customer's decisions of 28.12.2026). It is shown once, right after it is made; afterwards only
 * its last characters are known. */
export function OwnAppKey({ app }: { app: OwnApp }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const path = `/c/${company.public_id}/own-apps/${app.id}/key`;
  const make = useCommand<Record<string, never>, { app: OwnApp; key: string | null }>(path);
  const revoke = useCommand<Record<string, never>, { app: OwnApp }>(path, "DELETE");
  // "" — made, but the answer with the key was lost on its way.
  const [shown, setShown] = useState<string | null>(null);
  const [asking, setAsking] = useState<"new" | "revoke" | null>(null);
  const [copied, setCopied] = useState(false);
  const pending = make.pending || revoke.pending;
  const zone = company.timezone ?? deviceTimeZone();

  async function run(what: "new" | "revoke") {
    make.clearError();
    revoke.clearError();
    const done = what === "new" ? await make.run({}) : await revoke.run({});
    setAsking(null);
    if (!done) return;
    setCopied(false);
    setShown("key" in done && what === "new" ? ((done as { key: string | null }).key ?? "") : null);
    await client.invalidateQueries({ queryKey: ["company", company.public_id] });
    await client.invalidateQueries({ queryKey: ["own-app-history", company.public_id, app.id] });
  }

  const readable = Boolean(app.data_access?.length);
  return (
    <section className="app-key" aria-label={t("own_apps.key")}>
      <h3>{t("own_apps.key")}</h3>
      {shown ? (
        <>
          <p role="status">{t("own_apps.key_once")}</p>
          <div className="key-text" data-testid="own-app-key">
            {shown}
          </div>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(shown);
                setCopied(true);
              }}
            >
              {t(copied ? "own_apps.copied" : "own_apps.copy")}
            </button>
          </div>
        </>
      ) : app.key ? (
        <>
          {shown === "" ? <p role="alert">{t("own_apps.key_lost")}</p> : null}
          <p>
            {t("own_apps.key_state", {
              hint: app.key.hint,
              day: new Intl.DateTimeFormat(i18n.language, { dateStyle: "long", timeZone: zone }).format(
                new Date(app.key.created_at),
              ),
            })}
          </p>
          <p className="muted small">
            {app.key.last_used_at
              ? t("own_apps.key_used", { when: formatMoment(app.key.last_used_at, zone, i18n.language) })
              : t("own_apps.key_unused")}
          </p>
          {asking ? (
            <div className="actions">
              <span>{t(asking === "new" ? "own_apps.key_new_ask" : "own_apps.key_revoke_ask")}</span>
              <button
                type="button"
                className={asking === "revoke" ? "danger" : undefined}
                disabled={pending}
                onClick={() => void run(asking)}
              >
                {t(asking === "new" ? "own_apps.key_make" : "own_apps.key_revoke")}
              </button>
              <button type="button" className="secondary" onClick={() => setAsking(null)}>
                {t("common.cancel")}
              </button>
            </div>
          ) : (
            <div className="actions">
              {readable ? (
                <button type="button" className="secondary" onClick={() => setAsking("new")}>
                  {t("own_apps.key_new")}
                </button>
              ) : null}
              <button type="button" className="secondary" onClick={() => setAsking("revoke")}>
                {t("own_apps.key_revoke")}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <p>{t("own_apps.key_about")}</p>
          <div className="actions">
            <button type="button" disabled={pending} onClick={() => void run("new")}>
              {t("own_apps.key_make")}
            </button>
          </div>
        </>
      )}
      <ErrorMessage error={make.error ?? revoke.error} />
      <p>
        <a href="/developers" target="_blank" rel="noopener">
          {t("own_apps.reference")}
        </a>
      </p>
    </section>
  );
}

/** What an action was about, in words: the journal keeps the fields of the application. */
function useDetails() {
  const { t } = useTranslation();
  return ({ after, before }: JournalEntry): string[] => {
    const kept = after ?? before ?? {};
    if ("hint" in kept) return [t("own_apps.key_ends", { hint: String(kept.hint) })];
    if (Array.isArray(kept.clients)) return [t("own_apps.clients_read", { count: kept.clients.length })];
    const parts: string[] = [];
    if ("name" in kept) parts.push(`${t("own_apps.name")}: ${String(kept.name)}`);
    if ("description" in kept) parts.push(`${t("own_apps.about")}: ${String(kept.description) || "—"}`);
    if ("url" in kept) parts.push(`${t("own_apps.url")}: ${String(kept.url)}`);
    if (Array.isArray(kept.data_access))
      parts.push(
        `${t("own_apps.gets")}: ${kept.data_access.map((data) => t(`app_data.${String(data)}`)).join("; ") || t("own_apps.data_none")}`,
      );
    if ("enabled" in kept) parts.push(t(kept.enabled ? "own_apps.on" : "own_apps.off"));
    return parts;
  };
}

/** What was done with the application and when it read the documents of clients. */
export function OwnAppHistory({ app }: { app: OwnApp }) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const details = useDetails();
  const zone = company.timezone ?? deviceTimeZone();
  const history = useApi<{ history: JournalEntry[] }>(
    ["own-app-history", company.public_id, app.id],
    `/c/${company.public_id}/own-apps/${app.id}/history`,
  );
  return (
    <div className="table-scroll" tabIndex={0}>
      {history.isLoading ? <Loading /> : null}
      <ErrorMessage error={history.error as ApiError | null} />
      {history.data ? (
        <table>
          <thead>
            <tr>
              <th>{t("history.when")}</th>
              <th>{t("history.author")}</th>
              <th>{t("history.action")}</th>
              <th>{t("own_apps.details")}</th>
            </tr>
          </thead>
          <tbody>
            {history.data.history.map((entry) => (
              <tr key={entry.id}>
                <td className="small">{formatMoment(entry.occurred_at, zone, i18n.language)}</td>
                <td className="small">{entry.actor.name || entry.actor.user_id || t("own_apps.itself")}</td>
                <td className="small">{t(`actions.${entry.action.replaceAll(".", "_")}`)}</td>
                <td className="small own-app-url">
                  {details(entry).map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
