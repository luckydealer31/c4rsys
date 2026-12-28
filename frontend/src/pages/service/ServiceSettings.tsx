import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import type { Location, ServicePost } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, IconButton, Loading, Modal } from "../../components/ui";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { ServiceActCard } from "../documents/Requirements";
import { useLocations } from "../settings/LocationsPage";
import { named, serviceLocations, useServicePosts } from "./hooks";
import { SubTabs } from "../../layout/SectionTabs";

type SettingsList = "posts" | "act";
const LISTS: SettingsList[] = ["posts", "act"];

/** The tab «Settings» of «Service» (customer's decision of 25.12.2026): the service locations with
 * their posts, and the act of the done works. They stood in the catalog of works before. */
export function ServiceSettings({ q }: { q: string }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const list = LISTS.find((key) => key === params.get("list")) ?? "posts";
  return (
    <>
      <InSubBar>
        <div className="tabs-bar">
          <SubTabs
                section="service_settings"
            label={t("service.tab_settings")}
            items={[
              ["posts", t("service.settings_posts")],
              ["act", t("documents.service_act_title")],
            ]}
            value={list}
            onChange={(key) => setParams({ tab: "settings", ...(key === "posts" ? {} : { list: key }) })}
          />
        </div>
      </InSubBar>
      {list === "posts" ? <Posts q={q} /> : <ServiceActCard />}
    </>
  );
}

/** Which window is open: a new post of a location, or a post to change. */
type Editing = { location: Location; post?: ServicePost };

/** Posts are optional; the general zone exists by itself (§ 16.3.1–16.3.2). A card for each
 * service location. */
function Posts({ q }: { q: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const locations = useLocations();
  const posts = useServicePosts();
  const [editing, setEditing] = useState<Editing | null>(null);
  const all = serviceLocations(locations.data?.locations);
  const needed = (l: Location) => (posts.data?.posts ?? []).filter((p) => p.location_id === l.id);
  // Found by the name of the location with all its posts, or by the name of a post.
  const places = all.filter((l) => named(l, q) || needed(l).some((p) => named(p, q)));
  return (
    <>
      {locations.isLoading || posts.isLoading ? <Loading /> : null}
      <ErrorMessage error={(locations.error ?? posts.error) as never} />
      {locations.data && all.length === 0 ? <p className="muted">{t("service.no_locations")}</p> : null}
      {all.length && places.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {posts.data ? (
        <div className="post-places">
          {places.map((l) => {
            const here = needed(l).filter((p) => named(l, q) || named(p, q));
            // The archived ones stand after the others.
            const rows = [...here.filter((p) => p.state !== "archived"), ...here.filter((p) => p.state === "archived")];
            return (
              <section key={l.id} className="card" data-testid="post-place" aria-label={l.name}>
                <div className="order-contents-head">
                  <div>
                    <h2>
                      <Link to={companyPath(company, `/company/locations/${l.id}`)}>{l.name}</Link>
                    </h2>
                    {l.address ? <div className="muted small">{l.address}</div> : null}
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className="secondary small"
                      aria-label={`${t("service.add_post")}: ${l.name}`}
                      onClick={() => setEditing({ location: l })}
                    >
                      {t("service.add_post")}
                    </button>
                  </div>
                </div>
                {rows.map((p) => (
                  <div key={p.id} className="list-link catalog-row">
                    <div>
                      <strong>{p.name}</strong>{" "}
                      {p.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
                    </div>
                    <IconButton icon="edit" label={`${t("common.edit")}: ${p.name}`} onClick={() => setEditing({ location: l, post: p })} />
                  </div>
                ))}
                <div className="list-link catalog-row">
                  <div>
                    <strong>{t("service.general_zone")}</strong>
                    <div className="muted small">{t("service.general_zone_hint")}</div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : null}
      {editing ? <PostWindow key={editing.post?.id ?? "new"} {...editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function PostWindow({ location, post, onClose }: Editing & { onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const queryClient = useQueryClient();
  const [name, setName] = useState(post?.name ?? "");
  const path = `/c/${company.public_id}/service/posts`;
  const save = useCommand<Record<string, unknown>, { post: ServicePost }>(post ? `${path}/${post.id}` : path, post ? "PATCH" : "POST");
  const archived = post?.state === "archived";

  async function run(body: Record<string, unknown>) {
    const result = await save.run(post ? { ...body, expected_version: post.version } : { ...body, location_id: location.id });
    if (!result) return;
    await queryClient.invalidateQueries({ queryKey: ["service-posts", company.public_id] });
    onClose();
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    // Nothing is changed: the window is only closed.
    if (post && name.trim() === post.name) onClose();
    else void run({ name: name.trim() });
  }

  return (
    <Modal title={`${post ? post.name : t("service.new_post")} — ${location.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("service.post_name")}>
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </Field>
        <ErrorMessage error={save.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !name.trim()}>
            {post ? t("common.save") : t("service.add_post")}
          </button>
          {post ? (
            <button type="button" className="secondary" disabled={save.pending} onClick={() => void run({ archived: !archived })}>
              {archived ? t("service.restore") : t("service.archive")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}
