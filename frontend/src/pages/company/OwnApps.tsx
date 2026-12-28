import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import type { AppData, OwnApp } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Icon } from "../../components/icons";
import { Avatar } from "../../components/images";
import { ErrorMessage, Field, Info, Modal } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { OwnAppHistory, OwnAppKey } from "./OwnAppKey";

type Written = { name: string; description: string; url: string; data_access: AppData[] };

/** In the order of the server. The documents of clients stand under the clients: without them they
 * would be of nobody. */
const DATA: AppData[] = [
  "clients",
  "client_documents",
  "counterparties",
  "vehicles",
  "rentals",
  "orders",
  "service",
  "warehouse",
];

/** Who makes the applications of the company's own: an owner or an employee with the full rights
 * of an administrator (customer's decision of 28.12.2026). The server checks it. */
export function useMayOwnApps(): boolean {
  const { employment } = useCompany();
  return Boolean(employment?.is_owner || employment?.has_full_rights);
}

/** The company is read again: its applications are in it, and so is the menu. */
function useRefresh() {
  const company = useCompany();
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ["company", company.public_id] });
}

/** «Add an application» of the company's own (§ 25.7.4; customer's decisions of 28.12.2026), and
 * the same window to change it. */
export function OwnAppForm({ app, onClose }: { app?: OwnApp; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  const [value, setValue] = useState<Written>({
    name: app?.name ?? "",
    description: app?.description ?? "",
    url: app?.url ?? "",
    data_access: app?.data_access ?? [],
  });
  // A new application that reads something needs a key: it is offered at once.
  const [added, setAdded] = useState<string | null>(null);
  const fresh = company.own_apps?.find((one) => one.id === added);
  const add = useCommand<Written, { app: OwnApp }>(`/c/${company.public_id}/own-apps`);
  const change = useCommand<Written & { expected_version: number }, { app: OwnApp }>(
    `/c/${company.public_id}/own-apps/${app?.id}`,
    "PATCH",
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const saved = app ? await change.run({ ...value, expected_version: app.version }) : await add.run(value);
    if (!saved) return;
    await refresh();
    if (!app && saved.app.data_access?.length) setAdded(saved.app.id);
    else onClose();
  }

  const mark = (data: AppData, on: boolean) => {
    const marked = new Set(value.data_access);
    if (on) marked.add(data);
    else marked.delete(data);
    if (!marked.has("clients")) marked.delete("client_documents");
    setValue({ ...value, data_access: DATA.filter((one) => marked.has(one)) });
  };

  if (fresh)
    return (
      <Modal title={fresh.name} onClose={onClose}>
        <OwnAppKey app={fresh} />
        <div className="actions">
          <button type="button" className="secondary" onClick={onClose}>
            {t("own_apps.done")}
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title={t(app ? "own_apps.change_title" : "own_apps.add")} onClose={onClose}>
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <Field label={t("own_apps.name")}>
          <input
            required
            autoFocus
            maxLength={40}
            value={value.name}
            onChange={(event) => setValue({ ...value, name: event.target.value })}
          />
        </Field>
        <Field label={t("own_apps.about")}>
          <textarea
            rows={3}
            maxLength={200}
            value={value.description}
            onChange={(event) => setValue({ ...value, description: event.target.value })}
          />
        </Field>
        <Field label={t("own_apps.url")} info={t("own_apps.url_info")}>
          <input
            required
            inputMode="url"
            autoComplete="off"
            maxLength={500}
            placeholder="https://"
            value={value.url}
            onChange={(event) => setValue({ ...value, url: event.target.value })}
          />
        </Field>
        <fieldset className="app-data">
          <legend>
            {t("own_apps.data")}
            <Info text={t("own_apps.data_info")} />
          </legend>
          {DATA.map((data) => (
            <label key={data} className={data === "client_documents" ? "check under" : "check"}>
              <input
                type="checkbox"
                checked={value.data_access.includes(data)}
                disabled={data === "client_documents" && !value.data_access.includes("clients")}
                onChange={(event) => mark(data, event.target.checked)}
              />
              {t(`app_data.${data}`)}
            </label>
          ))}
        </fieldset>
        <ErrorMessage error={add.error ?? change.error} />
        <div className="actions">
          <button type="submit" disabled={add.pending || change.pending}>
            {t(app ? "common.save" : "own_apps.add_button")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Everything about an application of the company's own; whoever may make them changes and
 * deletes it here. */
export function OwnAppWindow({
  app,
  button,
  open,
  may,
  error,
  onClose,
}: {
  app: OwnApp;
  button: ReactNode;
  open: ReactNode;
  may: boolean;
  error: ApiError | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const company = useCompany();
  const refresh = useRefresh();
  const [changing, setChanging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [history, setHistory] = useState(false);
  const remove = useCommand<Record<string, never>, { deleted: string }>(
    `/c/${company.public_id}/own-apps/${app.id}`,
    "DELETE",
  );
  const day = (value: string) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" }).format(new Date(value));
  if (changing) return <OwnAppForm app={app} onClose={() => setChanging(false)} />;
  return (
    <Modal
      roomy
      title={app.name}
      onClose={onClose}
      beside={
        may ? (
          <button
            type="button"
            className="icon-button head-icon"
            title={t(history ? "rentals.back_to_card" : "own_apps.history")}
            aria-label={t(history ? "rentals.back_to_card" : "own_apps.history")}
            onClick={() => setHistory(!history)}
          >
            <Icon name={history ? "undo" : "clock"} size={16} />
          </button>
        ) : undefined
      }
    >
      {history ? (
        <OwnAppHistory app={app} />
      ) : (
      <div className={app.enabled ? "app-window" : "app-window off"}>
        <div className="app-top">
          <Avatar file={null} name={app.name} size={60} square />
          <p>{app.description}</p>
          {button}
        </div>
        <ErrorMessage error={error} />
        <dl className="facts">
          <dt>{t("own_apps.who_sees")}</dt>
          <dd>{t("own_apps.only_yours")}</dd>
          <dt>{t("own_apps.url")}</dt>
          <dd className="own-app-url">{app.url}</dd>
          <dt>{t("own_apps.added")}</dt>
          <dd>{day(app.created_at)}</dd>
          <dt>{t("apps.updated")}</dt>
          <dd>{day(app.updated_at)}</dd>
          {app.data_access ? (
            <>
              <dt>{t("own_apps.gets")}</dt>
              <dd>{app.data_access.map((data) => t(`app_data.${data}`)).join("; ") || t("own_apps.data_none")}</dd>
            </>
          ) : null}
        </dl>
        {may && (app.data_access?.length || app.key) ? <OwnAppKey app={app} /> : null}
        {open ? <p className="own-app-open">{open}</p> : null}
        {may ? (
          asking ? (
            <div className="actions">
              <span>{t("own_apps.delete_ask")}</span>
              <button
                type="button"
                className="danger"
                disabled={remove.pending}
                onClick={async () => {
                  if (!(await remove.run({}))) return;
                  onClose();
                  await refresh();
                }}
              >
                {t("locations.delete_confirm")}
              </button>
              <button type="button" className="secondary" onClick={() => setAsking(false)}>
                {t("common.cancel")}
              </button>
            </div>
          ) : (
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setChanging(true)}>
                {t("own_apps.change")}
              </button>
              <button type="button" className="secondary" onClick={() => setAsking(true)}>
                {t("own_apps.delete")}
              </button>
            </div>
          )
        ) : null}
        <ErrorMessage error={remove.error} />
      </div>
      )}
    </Modal>
  );
}
