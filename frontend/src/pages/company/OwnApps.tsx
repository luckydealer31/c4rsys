import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { ApiError } from "../../api/client";
import type { OwnApp } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Avatar } from "../../components/images";
import { ErrorMessage, Field, Modal } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";

type Written = { name: string; description: string; url: string };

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
  });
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
    onClose();
  }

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
  const remove = useCommand<Record<string, never>, { deleted: string }>(
    `/c/${company.public_id}/own-apps/${app.id}`,
    "DELETE",
  );
  const day = (value: string) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" }).format(new Date(value));
  if (changing) return <OwnAppForm app={app} onClose={() => setChanging(false)} />;
  return (
    <Modal roomy title={app.name} onClose={onClose}>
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
        </dl>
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
    </Modal>
  );
}
