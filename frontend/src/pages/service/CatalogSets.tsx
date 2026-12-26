import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import type { ServiceWork, ServiceWorkGroup, ServiceWorkSet } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, IconButton, Loading, Modal } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { InSubBar } from "../../layout/SubBar";
import { ItemPicker } from "../warehouse/Receipts";
import { named, useCatalogPrices, useServiceWorks, useWorkGroups, useWorkSets, workTerms } from "./hooks";
import { groupWorks } from "./sets";
import { WorkOptions } from "./WorkSets";

/** Sets and groups in the catalog of works (customer's decision of 25.12.2026); the look is a
 * PROPOSAL (agent). */

function useCatalogRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(["service-works", "service-work-groups", "service-work-sets"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}

/** The list «Work sets» of the catalogs; `q` — the search of the section, by the name. */
export function Sets({ q }: { q: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const sets = useWorkSets();
  const works = useServiceWorks();
  const [editing, setEditing] = useState<ServiceWorkSet | "new" | null>(null);
  const may = can("service.catalog");
  const all = sets.data?.sets ?? [];
  const listed = all.filter((s) => named(s, q));
  // A set is made of the works of the catalog: without them there is nothing to make it of.
  const noWorks = works.data?.works.length === 0;
  return (
    <>
      {may && works.data && !noWorks ? (
        <InSubBar end>
          <div className="section-actions" role="group" aria-label={t("vehicles.actions_title")}>
            <button type="button" className="secondary" onClick={() => setEditing("new")}>
              {t("service.new_set")}
            </button>
          </div>
        </InSubBar>
      ) : null}
      {sets.isLoading || works.isLoading ? <Loading /> : null}
      {sets.data && all.length === 0 ? <p className="muted">{t("service.sets_hint")}</p> : null}
      {sets.data && all.length === 0 && noWorks ? <p className="muted">{t("service.sets_no_works")}</p> : null}
      {all.length && listed.length === 0 ? <p className="muted">{t("rentals.none_found")}</p> : null}
      {listed.length ? (
        <section className="card" data-testid="work-sets">
          {listed.map((s) => (
            <div key={s.id} className="list-link catalog-row">
              <div>
                <strong>{s.name}</strong> {s.state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
                <ul className="set-lines small">
                  {s.lines.map((line) => (
                    <li key={line.work_id}>
                      {line.name}
                      {line.work_state === "archived" ? <span className="badge">{t("tariffs.archived")}</span> : null}
                      {line.parts.length ? (
                        <span className="muted">
                          {": "}
                          {line.parts.map((p) => `${p.name}, ${Number(p.quantity)} ${t(`warehouse.unit_short_${p.unit}`)}`).join("; ")}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
              {may ? <IconButton icon="edit" label={`${t("common.edit")}: ${s.name}`} onClick={() => setEditing(s)} /> : null}
            </div>
          ))}
        </section>
      ) : null}
      {editing ? <SetWindow set={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

type PartForm = { item_id: string; name: string; unit: string; quantity: string };
type LineForm = { work_id: string; name: string; parts: PartForm[] };

function SetWindow({ set, onClose }: { set?: ServiceWorkSet; onClose: () => void }) {
  const { t } = useTranslation();
  const prices = useCatalogPrices();
  const company = useCompany();
  const can = useCan();
  const refresh = useCatalogRefresh();
  const works = useServiceWorks();
  const [name, setName] = useState(set?.name ?? "");
  const [lines, setLines] = useState<LineForm[]>(() =>
    (set?.lines ?? []).map((line) => ({
      work_id: line.work_id,
      name: line.name,
      parts: line.parts.map((p) => ({ item_id: p.item_id, name: p.name, unit: p.unit, quantity: String(Number(p.quantity)) })),
    })),
  );
  // The work a part is being chosen for.
  const [picking, setPicking] = useState<string | null>(null);
  const base = `/c/${company.public_id}/service/work-sets`;
  const save = useCommand<Record<string, unknown>, unknown>(set ? `${base}/${set.id}` : base, set ? "PATCH" : "POST");
  const archive = useCommand<Record<string, unknown>, unknown>(`${base}/${set?.id ?? ""}/${set?.state === "archived" ? "restore" : "archive"}`);
  const known = works.data?.works ?? [];
  const others = known.filter((w) => w.state === "active" && !lines.some((line) => line.work_id === w.id));
  const number = (value: string) => value.trim().replace(",", ".");
  const ready = Boolean(name.trim()) && lines.length > 0 && lines.every((line) => line.parts.every((p) => Number(number(p.quantity)) > 0));

  function change(workId: string, parts: (parts: PartForm[]) => PartForm[]) {
    setLines(lines.map((line) => (line.work_id === workId ? { ...line, parts: parts(line.parts) } : line)));
  }

  async function done(result: unknown) {
    if (result === null) return;
    await refresh();
    onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    await done(
      await save.run({
        name,
        lines: lines.map((line) => ({
          work_id: line.work_id,
          parts: line.parts.map((p) => ({ item_id: p.item_id, quantity: number(p.quantity) })),
        })),
        ...(set ? { expected_version: set.version } : {}),
      }),
    );
  }

  return (
    <Modal roomy title={set ? t("service.edit_set") : t("service.new_set")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("tariffs.name")}>
          <input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={t("service.set_name_example")} />
        </Field>
        {lines.map((line) => {
          const work = known.find((w) => w.id === line.work_id);
          return (
            <fieldset key={line.work_id} className="intake-records" data-testid="set-line">
              <legend>{line.name}</legend>
              <div className="small set-line-head">
                <span className="muted">{work ? workTerms(work, t, prices) : ""}</span>
                <button type="button" className="link" onClick={() => setLines(lines.filter((x) => x.work_id !== line.work_id))}>
                  {t("service.set_remove_work")}
                </button>
              </div>
              {line.parts.map((p) => {
                const unit = t(`warehouse.unit_short_${p.unit}`);
                return (
                  <div key={p.item_id} className="set-part small">
                    <span>{p.name}</span>
                    <span className="set-part-quantity">
                      <input
                        inputMode="decimal"
                        aria-label={`${p.name}, ${unit}`}
                        value={p.quantity}
                        onChange={(e) =>
                          change(line.work_id, (parts) => parts.map((x) => (x.item_id === p.item_id ? { ...x, quantity: e.target.value } : x)))
                        }
                      />{" "}
                      {unit}
                    </span>
                    <button
                      type="button"
                      className="link"
                      aria-label={`${t("receipts.remove_line")}: ${p.name}`}
                      onClick={() => change(line.work_id, (parts) => parts.filter((x) => x.item_id !== p.item_id))}
                    >
                      {t("receipts.remove_line")}
                    </button>
                  </div>
                );
              })}
              {can("warehouse.view") ? (
                picking === line.work_id ? (
                  <ItemPicker
                    onPick={(item) => {
                      setPicking(null);
                      change(line.work_id, (parts) =>
                        parts.some((p) => p.item_id === item.id) ? parts : [...parts, { item_id: item.id, name: item.name, unit: item.unit, quantity: "1" }],
                      );
                    }}
                  />
                ) : (
                  <button type="button" className="link small set-add-part" onClick={() => setPicking(line.work_id)}>
                    + {t("service.set_add_part")}
                  </button>
                )
              ) : null}
            </fieldset>
          );
        })}
        {works.data && known.every((w) => w.state === "archived") ? <p className="muted">{t("service.no_works")}</p> : null}
        {others.length ? (
          <Field label={t("service.set_add_work")}>
            <select
              value=""
              onChange={(e) => {
                const work = others.find((w) => w.id === e.target.value);
                if (work) setLines([...lines, { work_id: work.id, name: work.name, parts: [] }]);
              }}
            >
              <option value="">—</option>
              <WorkOptions works={others} />
            </select>
          </Field>
        ) : null}
        <p className="muted small">{t("service.set_note")}</p>
        <ErrorMessage error={save.error ?? archive.error} />
        <div className="actions">
          <button type="submit" disabled={save.pending || !ready}>
            {set ? t("common.save") : t("service.create_set")}
          </button>
          {set ? (
            <button
              type="button"
              className="secondary"
              disabled={archive.pending}
              onClick={async () => done(await archive.run({ expected_version: set.version }))}
            >
              {set.state === "archived" ? t("service.restore") : t("service.archive")}
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  );
}

/** The usual groups of a workshop, offered while the company has none of that name; examples, not
 * a fixed list. */
const IDEAS = ["chassis", "brakes", "engine", "body", "tyres"] as const;

export function GroupsWindow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const groups = useWorkGroups();
  const works = useServiceWorks();
  const [editing, setEditing] = useState<{ group?: ServiceWorkGroup; name: string } | null>(null);
  const known = groups.data?.groups ?? [];
  const ideas = IDEAS.map((idea) => t(`service.group_idea_${idea}`)).filter((name) => !known.some((g) => g.name.toLowerCase() === name.toLowerCase()));
  const count = (id: string) => (works.data?.works ?? []).filter((w) => w.group_id === id).length;
  if (editing) {
    return (
      <Modal roomy title={editing.group ? t("service.edit_group") : t("service.new_group")} onClose={onClose}>
        <GroupForm {...editing} works={works.data?.works ?? []} groups={known} onDone={() => setEditing(null)} />
      </Modal>
    );
  }
  return (
    <Modal roomy title={t("service.groups")} onClose={onClose}>
      {known.length === 0 ? <p className="muted small">{t("service.groups_hint")}</p> : null}
      {known.map((g) => (
        <div key={g.id} className="list-link catalog-row">
          <div>
            <strong>{g.name}</strong> <span className="muted small">{t("service.group_works", { n: count(g.id) })}</span>
          </div>
          <IconButton icon="edit" label={`${t("common.edit")}: ${g.name}`} onClick={() => setEditing({ group: g, name: g.name })} />
        </div>
      ))}
      {ideas.length ? (
        <div className="work-sets">
          <span className="muted small">{t("service.group_ideas")}</span>
          {ideas.map((name) => (
            <button key={name} type="button" className="toggle" onClick={() => setEditing({ name })}>
              + {name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="actions">
        <button type="button" onClick={() => setEditing({ name: "" })}>
          {t("service.new_group")}
        </button>
      </div>
    </Modal>
  );
}

function GroupForm({
  group,
  name: first,
  works,
  groups,
  onDone,
}: {
  group?: ServiceWorkGroup;
  name: string;
  works: ServiceWork[];
  groups: ServiceWorkGroup[];
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useCatalogRefresh();
  const [name, setName] = useState(first);
  const [chosen, setChosen] = useState(() => (group ? works.filter((w) => w.group_id === group.id).map((w) => w.id) : []));
  const base = `/c/${company.public_id}/service/work-groups`;
  const save = useCommand<Record<string, unknown>, unknown>(group ? `${base}/${group.id}` : base, group ? "PATCH" : "POST");
  const remove = useCommand<Record<string, unknown>, unknown>(`${base}/${group?.id ?? ""}/delete`);
  async function done(result: unknown) {
    if (result === null) return;
    await refresh();
    onDone();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await done(await save.run({ name, work_ids: chosen, ...(group ? { expected_version: group.version } : {}) }));
  }
  // Free works first: those of the other groups are rarely moved.
  const listed = groupWorks(works, groups).sort((a, b) => Number(b.id === group?.id) - Number(a.id === group?.id) || Number(a.id !== null) - Number(b.id !== null));
  return (
    <form className="stack" onSubmit={submit}>
      <Field label={t("tariffs.name")}>
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </Field>
      {works.length ? (
        <fieldset className="intake-records">
          <legend>{t("service.group_contents")}</legend>
          {listed.flatMap((g) =>
            g.works.map((w) => (
              <label key={w.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(w.id)}
                  onChange={() => setChosen(chosen.includes(w.id) ? chosen.filter((x) => x !== w.id) : [...chosen, w.id])}
                />{" "}
                {w.name} {g.id && g.id !== group?.id ? <span className="muted small">{t("service.group_now", { name: g.name })}</span> : null}
              </label>
            )),
          )}
        </fieldset>
      ) : null}
      <ErrorMessage error={save.error ?? remove.error} />
      <div className="actions">
        <button type="submit" disabled={save.pending || !name.trim()}>
          {group ? t("common.save") : t("service.create_group")}
        </button>
        {group ? (
          <button
            type="button"
            className="secondary"
            disabled={remove.pending}
            onClick={async () => done(await remove.run({ expected_version: group.version }))}
          >
            {t("service.delete_group")}
          </button>
        ) : null}
      </div>
      {group ? <p className="muted small">{t("service.delete_group_hint")}</p> : null}
    </form>
  );
}
