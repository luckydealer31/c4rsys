import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import { api, ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import { Icon } from "../../components/icons";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { Card, ErrorMessage, IconButton, Info, Loading, Modal, Switch } from "../../components/ui";
import { CompanyTabs } from "../../layout/CompanyTabs";
import { companyPath, useCompany } from "../../layout/CompanyShell";
import { hitDetail, hitPath, hitTitle, type SearchHit } from "../search/SearchPage";
import { TagChip, TagForm, useTags, type Tag, type TagGroup, type TagList, type TagLook } from "./Tags";

type Editing = { tag?: Tag; personal: boolean; groupId?: string | null };
/** What the window of a tile is opened for: a group — by its id, or «new» —, the tags of no
 * group, the personal tags. */
type Managing = { group: string } | "new" | "loose" | "mine";

/** The tab «Tags» of the company (customer's decisions of 17.11.2026): the tags of the company
 * by their groups — seen by everybody; made and changed with the right «Manage tags» or, in a
 * group, by the employees named in it — and the user's own personal tags. A tag leads to
 * everything it is put on. The groups stand as tiles; a tag is changed and removed in the window
 * its tile opens by the pencil (customer's decisions of 06.12.2026). */
export function TagsPage() {
  const { t } = useTranslation();
  const list = useTags();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [managing, setManaging] = useState<Managing | null>(null);
  const [archived, setArchived] = useState(false);
  const data = list.data;
  const every = data?.tags ?? [];
  const shown = every.filter((tag) => archived || !tag.archived);
  const hasArchived = every.some((tag) => tag.archived);

  const rows = (tags: Tag[]) => (
    <ul className="tag-rows">
      {tags.map((tag) => (
        <li key={tag.id} className={tag.archived ? "archived" : undefined}>
          <TagChip tag={tag} link />
          <span className="muted small">{t("tags.count", { count: tag.count ?? 0 })}</span>
          {tag.archived ? <span className="badge">{t("tags.archived")}</span> : null}
        </li>
      ))}
    </ul>
  );

  const groups = data?.groups ?? [];
  // A group of the system is named by the interface.
  const groupName = (group: TagGroup) => (group.code ? t(`tags.system_group_${group.code}`) : group.name);
  const isLoose = (tag: Tag) => !tag.personal && !groups.some((g) => g.id === tag.group_id);
  const loose = shown.filter(isLoose);
  const mine = shown.filter((tag) => tag.personal);
  const looseTitle = t(groups.length ? "tags.no_group" : "tags.company_title");
  const managed = typeof managing === "object" && managing ? groups.find((g) => g.id === managing.group) : undefined;
  const edit = (tag: Tag) => setEditing({ tag, personal: tag.personal, groupId: tag.group_id });
  return (
    <div className="page full">
      <h1 className="sr-only">{t("tags.title")}</h1>
      <CompanyTabs current="tags" />
      <div className="split">
        <div>
          {list.isLoading ? <Loading /> : null}
          <ErrorMessage error={list.error as ApiError | null} />
          {hasArchived ? (
            <div className="list-bar">
              <Switch name={t("tags.show_archived")} checked={archived} onChange={setArchived}>
                {t("tags.show_archived")}
              </Switch>
            </div>
          ) : null}
          {data ? (
            <div className="tag-tiles">
              {/* The tags of no group: «Tags of the company», or «Without a group» beside groups. */}
              {loose.length || !groups.length ? (
                <section className="card" data-testid="tags-loose">
                  <div className="tag-group-head">
                    <h2>{looseTitle}</h2>
                    {data.can_manage && every.some(isLoose) ? (
                      <IconButton
                        icon="edit"
                        label={t("tags.manage_named", { group: looseTitle })}
                        onClick={() => setManaging("loose")}
                      />
                    ) : null}
                  </div>
                  {loose.length ? rows(loose) : <p className="muted">{t("tags.none")}</p>}
                </section>
              ) : null}
              {groups.map((group) => {
                const tags = shown.filter((tag) => tag.group_id === group.id);
                return (
                  <section key={group.id} className="card tag-group">
                    <div className="tag-group-head">
                      <h2>{groupName(group)}</h2>
                      {group.can_create ? (
                        <button
                          type="button"
                          className="tag-add"
                          aria-label={t("tags.add_to_group", { group: groupName(group) })}
                          title={t("tags.add_to_group", { group: groupName(group) })}
                          onClick={() => setEditing({ personal: false, groupId: group.id })}
                        >
                          <Icon name="plus" size={12} /> {t("tags.add")}
                        </button>
                      ) : null}
                      {data.can_manage || group.can_create ? (
                        <IconButton
                          icon="edit"
                          label={t("tags.group_edit_named", { group: groupName(group) })}
                          onClick={() => setManaging({ group: group.id })}
                        />
                      ) : null}
                    </div>
                    <p className="muted small tag-group-note">
                      {group.code
                        ? t(`tags.system_where_${group.code}`)
                        : t("tags.group_where", {
                            kinds: group.kinds.length
                              ? group.kinds.map((kind) => t(`search.kind_${kind}`)).join(", ")
                              : t("tags.group_everywhere"),
                          })}
                      {group.members.length
                        ? ` · ${t("tags.group_makers", { names: group.members.map((m) => m.name).join(", ") })}`
                        : ""}
                    </p>
                    {tags.length ? rows(tags) : <p className="muted">{t("tags.none")}</p>}
                  </section>
                );
              })}
              <section className="card" data-testid="tags-mine">
                <div className="tag-group-head">
                  <h2>
                    {t("tags.personal_title")}
                    <Info text={t("tags.personal_hint")} />
                  </h2>
                  {every.some((tag) => tag.personal) ? (
                    <IconButton
                      icon="edit"
                      label={t("tags.manage_named", { group: t("tags.personal_title") })}
                      onClick={() => setManaging("mine")}
                    />
                  ) : null}
                </div>
                {mine.length ? rows(mine) : <p className="muted">{t("tags.none_personal")}</p>}
              </section>
            </div>
          ) : null}
        </div>
        <aside className="side-actions" aria-label={t("vehicles.actions_title")}>
          {data?.can_manage ? (
            <>
              <button type="button" className="button secondary" onClick={() => setEditing({ personal: false })}>
                <Icon name="plus" size={16} /> {t("tags.new")}
              </button>
              <button type="button" className="button secondary" onClick={() => setManaging("new")}>
                <Icon name="plus" size={16} /> {t("tags.group_new")}
              </button>
            </>
          ) : null}
          <button type="button" className="button secondary" onClick={() => setEditing({ personal: true })}>
            <Icon name="plus" size={16} /> {t("tags.new_personal")}
          </button>
        </aside>
      </div>
      {/* The window of a tile: the group itself — for whoever manages the tags — and its tags. */}
      {managing === "new" && data ? (
        <Modal title={t("tags.group_new")} onClose={() => setManaging(null)}>
          <GroupForm list={data} onClose={() => setManaging(null)} />
        </Modal>
      ) : null}
      {managed && data ? (
        <Modal
          title={managed.code || !data.can_manage ? groupName(managed) : t("tags.group_edit")}
          onClose={() => setManaging(null)}
        >
          <div className="tag-manage">
            {data.can_manage ? <GroupForm group={managed} list={data} onClose={() => setManaging(null)} /> : null}
            <h3>{t("tags.group_tags")}</h3>
            <TagManager tags={every.filter((tag) => tag.group_id === managed.id)} may={managed.can_create} onEdit={edit} />
          </div>
        </Modal>
      ) : null}
      {managing === "loose" && data ? (
        <Modal title={looseTitle} onClose={() => setManaging(null)}>
          <TagManager tags={every.filter(isLoose)} may={data.can_manage} onEdit={edit} />
        </Modal>
      ) : null}
      {managing === "mine" && data ? (
        <Modal title={t("tags.personal_title")} onClose={() => setManaging(null)}>
          <TagManager tags={every.filter((tag) => tag.personal)} may onEdit={edit} />
        </Modal>
      ) : null}
      {editing && data ? (
        <Modal
          title={t(editing.tag ? "tags.edit" : editing.personal ? "tags.new_personal" : "tags.new")}
          onClose={() => setEditing(null)}
        >
          <TagForm
            tag={editing.tag}
            personal={editing.personal}
            palette={data.palette}
            groups={groups}
            groupId={editing.groupId}
            canMove={data.can_manage}
            onClose={() => setEditing(null)}
          />
        </Modal>
      ) : null}
    </div>
  );
}

/** The tags of a tile in its window: each is changed, removed or brought back from the archive.
 * A tag put on records is not deleted but archived — said before it is done (customer's decision
 * of 06.12.2026). */
function TagManager({ tags, may, onEdit }: { tags: Tag[]; may: boolean; onEdit: (tag: Tag) => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const [asking, setAsking] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function act(tag: Tag, action: "remove" | "restore") {
    setPending(true);
    setError(null);
    try {
      await api(`/c/${company.public_id}/tags/${tag.id}/${action}`, {
        method: "POST",
        body: { expected_version: tag.version },
        idempotencyKey: crypto.randomUUID(),
      });
      await client.invalidateQueries({ queryKey: ["tags", company.public_id] });
      await client.invalidateQueries({ queryKey: ["tag-links", company.public_id] });
      setAsking(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, null));
    } finally {
      setPending(false);
    }
  }

  if (!tags.length) return <p className="muted">{t("tags.none")}</p>;
  return (
    <>
      <ul className="tag-rows" data-testid="tag-manage">
        {tags.map((tag) => {
          const used = (tag.count ?? 0) > 0;
          return (
            <li key={tag.id} className={tag.archived ? "archived" : undefined} style={{ flexWrap: "wrap" }}>
              <TagChip tag={tag} />
              <span className="muted small">{t("tags.count", { count: tag.count ?? 0 })}</span>
              {tag.archived ? <span className="badge">{t("tags.archived")}</span> : null}
              {may ? (
                <span className="tag-row-actions">
                  {tag.archived ? (
                    <IconButton icon="restore" label={t("tags.restore")} disabled={pending} onClick={() => void act(tag, "restore")} />
                  ) : (
                    <IconButton icon="edit" label={t("tags.edit")} onClick={() => onEdit(tag)} />
                  )}
                  {tag.archived && used ? null : (
                    <IconButton icon="trash" label={t("tags.remove")} onClick={() => setAsking(tag.id)} />
                  )}
                </span>
              ) : null}
              {asking === tag.id ? (
                <div className="alert warn with-icon small" role="alert" data-testid="tag-remove-ask" style={{ flexBasis: "100%", margin: "4px 0" }}>
                  <MotionIcon name="alert" size={18} autoplay />
                  <div>
                    {used ? t("tags.remove_used", { name: tag.name, count: tag.count ?? 0 }) : t("tags.remove_ask", { name: tag.name })}
                    <div className="actions" style={{ marginTop: 8 }}>
                      <button type="button" className="danger" disabled={pending} onClick={() => void act(tag, "remove")}>
                        {t(used ? "tags.archive" : "tags.remove")}
                      </button>
                      <button type="button" className="secondary" disabled={pending} onClick={() => setAsking(null)}>
                        {t("common.cancel")}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ErrorMessage error={error} />
    </>
  );
}

/** A group of tags: its name, where its tags are offered, how they look and who makes them. */
function GroupForm({ group, list, onClose }: { group?: TagGroup; list: TagList; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const client = useQueryClient();
  const [name, setName] = useState(group?.name ?? "");
  const [kinds, setKinds] = useState<Set<string>>(() => new Set(group?.kinds ?? []));
  const [look, setLook] = useState<TagLook>({
    style: group?.style ?? list.styles[0] ?? "fill",
    shape: group?.shape ?? list.shapes[0] ?? "round",
    border: group?.border ?? list.borders[0] ?? "none",
  });
  const [members, setMembers] = useState<Set<string>>(() => new Set((group?.members ?? []).map((m) => m.id)));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const base = `/c/${company.public_id}/tag-groups`;
  const flip = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  async function send(method: "POST" | "PATCH" | "DELETE") {
    setPending(true);
    setError(null);
    try {
      const body = { name, kinds: [...kinds], ...look, member_ids: [...members] };
      await api(method === "POST" ? base : `${base}/${group?.id}`, {
        method,
        body: method === "DELETE" ? undefined : method === "PATCH" ? { ...body, expected_version: group?.version } : body,
        idempotencyKey: crypto.randomUUID(),
      });
      await client.invalidateQueries({ queryKey: ["tags", company.public_id] });
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught : new ApiError(0, null));
    } finally {
      setPending(false);
    }
  }

  // One part of the look: a sample of each of its values, drawn with the other parts as chosen.
  const choice = (part: keyof TagLook, values: string[]) => (
    <div className="tag-look-line">
      <span>{t(`tags.group_${part}`)}</span>
      <div className="tag-choices" role="radiogroup" aria-label={t(`tags.group_${part}`)} data-testid={`group-${part}`}>
        {values.map((key) => (
          <button
            key={key}
            type="button"
            role="radio"
            className="tag-choice"
            aria-checked={look[part] === key}
            aria-pressed={look[part] === key}
            title={t(`tags.${part}_${key}`)}
            aria-label={t(`tags.${part}_${key}`)}
            onClick={() => setLook({ ...look, [part]: key })}
          >
            <TagChip
              tag={{ id: key, name: t("tags.style_sample"), color: "blue", personal: false, archived: false, version: 0 }}
              look={{ ...look, [part]: key }}
            />
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <form
      className="stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void send(group ? "PATCH" : "POST");
      }}
    >
      {/* A group of the system keeps its name and its purpose: only its people are named. */}
      {group?.code ? (
        <p className="muted">{t(`tags.system_where_${group.code}`)}</p>
      ) : (
        <>
          <label className="field">
            <span>{t("tags.group_name")}</span>
            <input value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
          </label>
          <fieldset className="tag-checks">
            <legend>
              {t("tags.group_kinds")}
              <Info text={t("tags.group_kinds_hint")} />
            </legend>
            {list.kinds.map((kind) => (
              <label key={kind}>
                <input type="checkbox" checked={kinds.has(kind)} onChange={() => setKinds(flip(kinds, kind))} />{" "}
                {t(`search.kind_${kind}`)}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {/* The look of the tags of the group: the shape, the outline and the filling, each apart. */}
      <fieldset className="tag-checks">
        <legend>
          {t("tags.group_look")}
          <Info text={t("tags.group_style_hint")} />
        </legend>
        {choice("shape", list.shapes)}
        {choice("border", list.borders)}
        {choice("style", list.styles)}
      </fieldset>
      <fieldset className="tag-checks">
        <legend>
          {t("tags.group_members")}
          <Info text={t("tags.group_members_hint")} />
        </legend>
        {(list.employees ?? []).map((employee) => (
          <label key={employee.id}>
            <input type="checkbox" checked={members.has(employee.id)} onChange={() => setMembers(flip(members, employee.id))} />{" "}
            {employee.name}
          </label>
        ))}
      </fieldset>
      <ErrorMessage error={error} />
      <div className="actions end">
        {group && !group.code ? (
          <button type="button" className="secondary" disabled={pending} title={t("tags.group_remove_hint")} onClick={() => void send("DELETE")}>
            {t("tags.group_remove")}
          </button>
        ) : null}
        <button type="submit" disabled={pending || !name.trim()}>
          {t("common.save")}
        </button>
      </div>
    </form>
  );
}

type TagObjects = { tag: Tag; can_manage: boolean; objects: Record<string, SearchHit[]> };
// The order of the groups on the page of a tag.
const KINDS = ["client", "investor", "counterparty", "employee", "vehicle", "rental", "order", "service_operation", "item", "task"];

/** The page of a tag: everything it is put on, by sections — only what the employee may see
 * there. */
export function TagPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  const company = useCompany();
  const navigate = useNavigate();
  const route = useLocation();
  const found = useApi<TagObjects>(["tag", company.public_id, id], `/c/${company.public_id}/tags/${id}/objects`);
  const list = useTags();
  const [editing, setEditing] = useState(false);
  const data = found.data;
  const kinds = KINDS.filter((kind) => data?.objects[kind]?.length);
  const group = (list.data?.groups ?? []).find((g) => g.id === data?.tag.group_id);
  return (
    <div className="page full">
      <CompanyTabs current="tags" />
      <div className="card-head">
        <IconButton
          icon="back"
          label={t("common.back")}
          onClick={() => (route.key === "default" ? navigate(companyPath(company, "/company/tags")) : navigate(-1))}
        />
        {data ? (
          <h1 className="tag-title">
            <TagChip tag={data.tag} />
          </h1>
        ) : null}
        {group ? <span className="muted">{group.code ? t(`tags.system_group_${group.code}`) : group.name}</span> : null}
        {data?.tag.archived ? <span className="badge">{t("tags.archived")}</span> : null}
        {data?.can_manage && !data.tag.archived ? (
          <IconButton icon="edit" label={t("tags.edit")} onClick={() => setEditing(true)} />
        ) : null}
      </div>
      {found.isLoading ? <Loading /> : null}
      <ErrorMessage error={found.error as ApiError | null} />
      {data && kinds.length === 0 ? (
        <Card>
          <p className="muted">{t("tags.nothing_marked")}</p>
        </Card>
      ) : null}
      {kinds.map((kind) => (
        <Card key={kind} title={t(`search.kind_${kind}`)}>
          <ul className="plain-list">
            {(data?.objects[kind] ?? []).map((hit) => (
              <li key={hit.id}>
                <Link to={companyPath(company, hitPath(hit))}>{hitTitle(hit, t)}</Link>
                {hit.detail ? <span className="muted"> · {hitDetail(hit, t)}</span> : null}
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {data && kinds.length ? <p className="muted small">{t("tags.scope_note")}</p> : null}
      {editing && data && list.data ? (
        <Modal title={t("tags.edit")} onClose={() => setEditing(false)}>
          <TagForm
            tag={data.tag}
            personal={data.tag.personal}
            palette={list.data.palette}
            groups={list.data.groups}
            canMove={list.data.can_manage}
            onClose={() => setEditing(false)}
          />
        </Modal>
      ) : null}
    </div>
  );
}
