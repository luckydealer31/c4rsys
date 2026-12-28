import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { JournalEntry, OwnApp } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Loading } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { fieldsOf, useDataReference } from "./appData";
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

  const readable = Object.keys(app.data_access ?? {}).length > 0;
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

type Choice = Record<string, string[] | undefined>;

/** The entries made before the choice of fields name the kinds alone. */
const asChoice = (value: unknown): Record<string, string[]> =>
  Array.isArray(value)
    ? Object.fromEntries(value.map((data) => [String(data), []]))
    : ((value ?? {}) as Record<string, string[]>);

/** What an action was about, in words: the journal keeps the fields of the application. */
function useDetails() {
  const { t } = useTranslation();
  const sections = useDataReference().data?.sections ?? [];
  const name = (code: string) => t(`api_codes.${code.replaceAll(".", "__")}`);
  // The database does not keep the order of the kinds.
  const place = (data: string) => sections.findIndex((one) => one.data === data);
  /** What `one` opens and `other` does not: a kind that is not there at all — whole, by the number
   * of its fields; of the others — every field by its name. */
  const difference = (one: Record<string, string[]>, other: Choice): string[] =>
    Object.entries(one)
      .sort(([a], [b]) => place(a) - place(b))
      .flatMap(([data, codes]) => {
        const kind = t(`app_data.${data}`);
        const had = other[data];
        if (had) return codes.filter((code) => !had.includes(code)).map((code) => `${kind} — ${name(code)}`);
        return [codes.length ? `${kind} (${t("own_apps.fields_number", { count: codes.length })})` : kind];
      });
  return ({ after, before }: JournalEntry): string[] => {
    const kept = after ?? before ?? {};
    if ("hint" in kept) return [t("own_apps.key_ends", { hint: String(kept.hint) })];
    if (Array.isArray(kept.clients)) {
      const read = [t("own_apps.clients_read", { count: kept.clients.length })];
      const papers = sections.find((one) => one.data === "client_documents");
      const codes = Array.isArray(kept.codes) ? kept.codes.map(String) : [];
      // All of them — nothing to tell apart.
      if (papers && codes.length < fieldsOf(papers).length) read.push(...codes.map(name));
      return read;
    }
    const parts: string[] = [];
    if ("name" in kept) parts.push(`${t("own_apps.name")}: ${String(kept.name)}`);
    if ("description" in kept) parts.push(`${t("own_apps.about")}: ${String(kept.description) || "—"}`);
    if ("url" in kept) parts.push(`${t("own_apps.url")}: ${String(kept.url)}`);
    if ("data_access" in kept) {
      const now = asChoice(kept.data_access);
      const was = after && before && "data_access" in before ? asChoice(before.data_access) : null;
      if (was) {
        parts.push(...difference(now, was).map((one) => `${t("own_apps.opened")}: ${one}`));
        parts.push(...difference(was, now).map((one) => `${t("own_apps.closed")}: ${one}`));
      } else parts.push(`${t("own_apps.gets")}: ${difference(now, {}).join("; ") || t("own_apps.data_none")}`);
    }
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
