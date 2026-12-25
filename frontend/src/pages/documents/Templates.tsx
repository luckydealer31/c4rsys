import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { CompanyDocument, DocumentTemplate } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { Card, ErrorMessage, Field, Loading, Modal } from "../../components/ui";
import { companyPath, useCan, useCompany } from "../../layout/CompanyShell";
import { SectionTabs } from "../../layout/SectionTabs";
import { BarPick, SubBar } from "../../layout/SubBar";
import { useFirstTab } from "../../layout/tabOrder";
import { DocumentTabs } from "./DocumentTabs";
import { SectionSearch } from "../search/SearchPage";
import { useDocumentKinds, useKindName } from "./DocumentsPage";
import { KindSigningCard, RecordLanguageCard, VersionSignatures } from "./Signing";
import { defaultLanguage, inLanguage, languagesOf, translationOf } from "./templateLanguage";

type Catalog = {
  fields: { code: string; source: string | null }[];
  tables: { code: string; columns: string[]; source: string }[];
  sources: Record<string, string[]>;
};

const SOURCES = ["rental", "order", "service_operation", "delivery", "client", "counterparty", "vehicle", "inspection", "payment", "none"] as const;

export function useTemplates() {
  const company = useCompany();
  return useApi<{ templates: DocumentTemplate[] }>(
    ["document-templates", company.public_id],
    `/c/${company.public_id}/document-templates`,
  );
}

function useCatalog() {
  const company = useCompany();
  return useApi<Catalog>(["document-fields", company.public_id], `/c/${company.public_id}/document-fields`);
}

export function fieldLabel(code: string, t: ReturnType<typeof useTranslation>["t"]): string {
  return t(`document_fields.${code.replace(".", "__")}`, { defaultValue: code });
}

/** The languages of the starting templates in a list of choice, each by its own name. */
function LanguageOptions({ languages }: { languages: string[] }) {
  const { t } = useTranslation();
  return (
    <>
      {languages.map((code) => (
        <option key={code} value={code}>
          {t(`languages.${code}`, { defaultValue: code.toUpperCase() })}
        </option>
      ))}
    </>
  );
}

/** The language a document is made in: that of the interface until another is chosen. */
export function useTemplateLanguage(templates: DocumentTemplate[]) {
  const { i18n } = useTranslation();
  const [chosen, setChosen] = useState("");
  const languages = languagesOf(templates);
  return {
    languages,
    language: languages.includes(chosen) ? chosen : defaultLanguage(languages, i18n.language),
    setLanguage: setChosen,
  };
}

/** The choice of the language in a form; with one language there is nothing to choose. */
export function TemplateLanguageField({ languages, value, onChange }: { languages: string[]; value: string; onChange: (language: string) => void }) {
  const { t } = useTranslation();
  if (languages.length < 2) return null;
  return (
    <Field label={t("documents.template_language")}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <LanguageOptions languages={languages} />
      </select>
    </Field>
  );
}

/** The name of a template in a choice; its language is written when it is not the chosen one. */
export function templateName(x: DocumentTemplate, language: string): string {
  return x.language && x.language !== language ? `${x.title} · ${x.language.toUpperCase()}` : x.title;
}

/** A starting template is changed only as a copy: a template of the company (§ 18.1.5). */
function useCopyTemplate() {
  const company = useCompany();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const copy = useCommand<Record<string, unknown>, { template: DocumentTemplate }>(`/c/${company.public_id}/document-templates`);
  async function copyOf(id: string) {
    const result = await copy.run({ copy_from: id });
    if (result) {
      await queryClient.invalidateQueries({ queryKey: ["document-templates"] });
      navigate(companyPath(company, `/documents/templates/${result.template.id}`));
    }
  }
  return { copyOf, pending: copy.pending, error: copy.error };
}

type TemplateTab = "own" | "starting" | "signing";

/** Templates (§ 18.1.5): the company's own, the starting ones of the system and the ways of
 * signing — each a tab of the line under «Documents» and «Templates» (customer's decision of
 * 24.12.2026). No headings: the tabs name what is shown. */
export function TemplatesPage() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const first = useFirstTab("document_templates");
  const list = useTemplates();
  const [shown, setShown] = useState<"" | "all">("");
  const [q, setQ] = useState("");
  const named = (x: DocumentTemplate) => x.title.toLowerCase().includes(q.toLowerCase());
  const items = list.data?.templates ?? [];
  const languages = languagesOf(items);
  // The chosen language is in the address: it stays when a template is opened and closed.
  const asked = params.get("lang") ?? "";
  const language = languages.includes(asked) ? asked : defaultLanguage(languages, i18n.language);
  const tabs: { key: TemplateTab; text: string }[] = [
    { key: "own", text: t("documents.own_templates") },
    { key: "starting", text: t("documents.starting_templates") },
    { key: "signing", text: t("documents.kind_methods") },
  ];
  const tab = tabs.find((x) => x.key === params.get("tab"))?.key ?? first(tabs.map((x) => x.key)) ?? "own";
  return (
    <div className="page full">
      <DocumentTabs
        current="templates"
        end={
          <div className="section-end">
            <SectionSearch compact value={q} onSearch={setQ} />
          </div>
        }
      />
      <SubBar
        main={
          <SectionTabs
            sub
            section="document_templates"
            label={t("documents.templates")}
            current={tab}
            tabs={tabs}
            onSelect={(key) => setParams({ tab: key })}
          />
        }
        end={
          tab === "own" ? (
            <div className="section-actions">
              <BarPick label={t("documents.show")} value={shown} onChange={(value) => setShown(value as typeof shown)}>
                <option value="">{t("documents.show_active")}</option>
                <option value="all">{t("documents.show_all")}</option>
              </BarPick>
            </div>
          ) : tab === "starting" ? (
            <div className="section-actions">
              <LanguagePick languages={languages} value={language} onChange={(code) => setParams({ tab, lang: code }, { replace: true })} />
            </div>
          ) : null
        }
      />
      {tab === "signing" ? (
        <>
          {q ? null : <RecordLanguageCard />}
          <KindSigningCard q={q} />
        </>
      ) : list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorMessage error={list.error instanceof ApiError ? list.error : null} />
      ) : tab === "own" ? (
        <OwnTemplates q={q} items={items.filter((x) => !x.system && (shown || x.state === "active") && named(x))} />
      ) : (
        <StartingTemplates items={inLanguage(items, language).filter((x) => x.system && named(x))} />
      )}
    </div>
  );
}

/** What a template is, in a row of a list. */
function TemplateCells({ x }: { x: DocumentTemplate }) {
  const { t } = useTranslation();
  const company = useCompany();
  const kinds = useDocumentKinds();
  const kindName = useKindName();
  return (
    <>
      <td>
        <Link to={companyPath(company, `/documents/templates/${x.id}`)}>{x.title}</Link>{" "}
        {x.state === "archived" ? <span className="badge">{t("documents.archived")}</span> : null}
      </td>
      <td className="small">{kindName(kinds.data?.kinds.find((k) => k.id === x.kind_id))}</td>
      <td className="small">{t(`documents.source_${x.source}`)}</td>
      <td className="small">{x.language ? x.language.toUpperCase() : "—"}</td>
    </>
  );
}

/** The company's own templates: each is opened to be edited, and deleted — or, when documents
 * were made by it, put into the archive and returned from it. */
function OwnTemplates({ items, q }: { items: DocumentTemplate[]; q: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const navigate = useNavigate();
  const restore = useArchiveTemplate();
  const [removing, setRemoving] = useState<DocumentTemplate | null>(null);
  return (
    <Card>
      <ErrorMessage error={restore.error} />
      {items.length === 0 && q ? (
        <p className="muted">{t("search.nothing")}</p>
      ) : items.length === 0 ? (
        <>
          <p className="muted">{t("documents.no_own_templates")}</p>
          <div className="actions">
            <Link className="button secondary" to={companyPath(company, "/documents/templates?tab=starting")}>
              {t("documents.to_starting")}
            </Link>
          </div>
        </>
      ) : (
        <table className="template-list">
          <tbody>
            {items.map((x) => (
              <tr key={x.id}>
                <TemplateCells x={x} />
                {can("documents.templates") ? (
                  <td className="template-actions">
                    <div className="row-actions">
                      {x.state === "archived" ? (
                        <button type="button" className="secondary small" disabled={restore.pending} onClick={() => void restore.set(x, false)}>
                          {t("documents.restore_template")}
                        </button>
                      ) : (
                        <button type="button" className="secondary small" onClick={() => navigate(companyPath(company, `/documents/templates/${x.id}`))}>
                          {t("documents.own_edit")}
                        </button>
                      )}
                      {x.state === "archived" ? null : (
                        <button type="button" className="secondary small" onClick={() => setRemoving(x)}>
                          {t("documents.own_delete")}
                        </button>
                      )}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {removing ? <RemoveTemplate template={removing} onClose={() => setRemoving(null)} onDone={() => setRemoving(null)} /> : null}
    </Card>
  );
}

function StartingTemplates({ items }: { items: DocumentTemplate[] }) {
  const { t } = useTranslation();
  const can = useCan();
  const copy = useCopyTemplate();
  return (
    <Card>
      <ErrorMessage error={copy.error} />
      {items.length === 0 ? <p className="muted">{t("search.nothing")}</p> : null}
      <table className="template-list">
        <tbody>
          {items.map((x) => (
            <tr key={x.id}>
              <TemplateCells x={x} />
              {can("documents.templates") ? (
                <td className="template-actions">
                  <div className="row-actions">
                    <button type="button" className="secondary small" disabled={copy.pending} onClick={() => void copy.copyOf(x.id)}>
                      {t("documents.copy_template")}
                    </button>
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function useRefreshTemplates() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ["document-templates"] });
    await queryClient.invalidateQueries({ queryKey: ["document-template"] });
  };
}

/** Into the archive and back: an archived template is not offered for new documents. */
function useArchiveTemplate() {
  const company = useCompany();
  const refresh = useRefreshTemplates();
  const command = useCommand<{ id: string; archived: boolean; expected_version: number }, unknown>(
    (body) => `/c/${company.public_id}/document-templates/${body.id}`,
    "PATCH",
  );
  async function set(x: DocumentTemplate, archived: boolean) {
    const done = (await command.run({ id: x.id, archived, expected_version: x.version })) !== null;
    if (done) await refresh();
    return done;
  }
  return { set, pending: command.pending, error: command.error };
}

/** The window of deleting: a template nothing refers to is deleted; one that documents were made
 * by goes to the archive; one that is required for a rental is first taken out of there
 * (§ 24.4.6; customer's remark of 24.12.2026). */
function RemoveTemplate({ template, onClose, onDone }: { template: DocumentTemplate; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const refresh = useRefreshTemplates();
  const archive = useArchiveTemplate();
  // Asked anew each time: a document may have been made since the list was read.
  const { data, refetch, isFetching } = useApi<{ template: DocumentTemplate }>(
    ["document-template-held", company.public_id, template.id],
    `/c/${company.public_id}/document-templates/${template.id}`,
  );
  useEffect(() => void refetch(), [refetch]);
  const remove = useCommand<Record<string, never>, unknown>(`/c/${company.public_id}/document-templates/${template.id}`, "DELETE");
  const held = data?.template.held_by;
  const name = template.title;
  return (
    <Modal centered title={t("documents.delete_template")} onClose={onClose}>
      {!data || isFetching ? (
        <Loading />
      ) : held === "requirement" ? (
        <>
          <p style={{ marginTop: 0 }}>{t("documents.delete_required", { name })}</p>
          {can("company.settings") ? (
            <div className="actions centered-actions">
              <Link className="button secondary" to={companyPath(company, "/settings/rental")}>
                {t("documents.delete_required_open")}
              </Link>
            </div>
          ) : null}
        </>
      ) : held === "documents" ? (
        <>
          <p style={{ marginTop: 0 }}>{t("documents.delete_kept", { name })}</p>
          <ErrorMessage error={archive.error} />
          <div className="actions centered-actions">
            <button type="button" disabled={archive.pending} onClick={() => void archive.set(data.template, true).then((done) => (done ? onDone() : undefined))}>
              {t("documents.archive_button")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>{t("documents.delete_ask", { name })}</p>
          <ErrorMessage error={remove.error} />
          <div className="actions centered-actions">
            <button
              type="button"
              className="danger"
              disabled={remove.pending}
              onClick={async () => {
                if ((await remove.run({})) === null) return;
                onDone();
                await refresh();
              }}
            >
              {t("documents.own_delete")}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function LanguagePick({ languages, value, onChange }: { languages: string[]; value: string; onChange: (language: string) => void }) {
  const { t } = useTranslation();
  if (languages.length < 2) return null;
  return (
    <BarPick label={t("documents.template_language")} value={value} onChange={onChange}>
      <LanguageOptions languages={languages} />
    </BarPick>
  );
}

/** A template: the company's own is edited; a starting one is looked at in any of its languages
 * and copied. */
export function TemplatePage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const company = useCompany();
  const refresh = useRefreshTemplates();
  const list = useTemplates();
  const query = useApi<{ template: DocumentTemplate }>(["document-template", company.public_id, id], `/c/${company.public_id}/document-templates/${id}`, Boolean(id));
  const template = query.data?.template;
  const starting = list.data?.templates.find((x) => x.system && x.id === id);
  if (starting) {
    return (
      <StartingTemplate template={starting} all={list.data?.templates ?? []}>
        {template ? (
          <TemplateOutline html={template.html ?? ""} />
        ) : query.isLoading ? (
          <Loading />
        ) : (
          <ErrorMessage error={query.error instanceof ApiError ? query.error : null} />
        )}
      </StartingTemplate>
    );
  }
  if (query.isLoading || list.isLoading) return <Loading />;
  if (!template) return <ErrorMessage error={query.error instanceof ApiError ? query.error : null} />;
  return (
    <div className="page">
      <BackToTemplates tab="own" />
      <h1>
        {template.title} {template.state === "archived" ? <span className="badge">{t("documents.archived")}</span> : null}
      </h1>
      <TemplateForm
        key={template.version}
        template={template}
        onSaved={refresh}
      />
    </div>
  );
}

function BackToTemplates({ tab, language }: { tab: TemplateTab; language?: string }) {
  const { t } = useTranslation();
  const company = useCompany();
  return (
    <p>
      <Link to={companyPath(company, `/documents/templates?tab=${tab}${language ? `&lang=${language}` : ""}`)}>← {t("documents.templates")}</Link>
    </p>
  );
}

function StartingTemplate({ template, all, children }: { template: DocumentTemplate; all: DocumentTemplate[]; children: ReactNode }) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const navigate = useNavigate();
  const copy = useCopyTemplate();
  const languages = languagesOf(all.filter((x) => x.code === template.code));
  // Opened from the middle of the list, a text is read from its beginning; when the language is
  // changed, the place of the reading stays.
  useEffect(() => window.scrollTo(0, 0), []);
  function turnTo(language: string) {
    const other = translationOf(all, template.id, language);
    if (other) navigate(companyPath(company, `/documents/templates/${other.id}`), { replace: true });
  }
  return (
    <div className="page">
      <BackToTemplates tab="starting" language={template.language} />
      <div className="card-head">
        <h1>{template.title}</h1>
        <LanguagePick languages={languages} value={template.language} onChange={turnTo} />
        {can("documents.templates") ? (
          <button type="button" className="secondary at-end" disabled={copy.pending} onClick={() => void copy.copyOf(template.id)}>
            {t("documents.copy_template")}
          </button>
        ) : null}
      </div>
      <p className="muted small">{t("documents.starting_hint")}</p>
      <ErrorMessage error={copy.error} />
      {children}
    </div>
  );
}

/** The text of a template with the names of the data in place of the codes of the empty fields. */
function TemplateOutline({ html }: { html: string }) {
  const { t } = useTranslation();
  const safe = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const named = html.replace(/\{\{([a-z_]+\.[a-z_]+)\}\}/g, (_, code: string) => safe(fieldLabel(code, t)));
  return <div className="document-content" dangerouslySetInnerHTML={{ __html: named }} />;
}

function TemplateForm({ template, onSaved }: { template: DocumentTemplate; onSaved: () => Promise<void> }) {
  const { t } = useTranslation();
  const company = useCompany();
  const kinds = useDocumentKinds();
  const kindName = useKindName();
  const catalog = useCatalog();
  const can = useCan();
  const navigate = useNavigate();
  const copy = useCopyTemplate();
  const archive = useArchiveTemplate();
  const [removing, setRemoving] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState(template.title);
  const [kindId, setKindId] = useState(template.kind_id);
  const [source, setSource] = useState(template.source);
  const [language, setLanguage] = useState(template.language);
  const [content, setContent] = useState(template.content);
  const [required, setRequired] = useState<string[]>(template.required_fields);
  const [signers, setSigners] = useState<Record<string, boolean>>(template.signers);
  const save = useCommand<Record<string, unknown>, { template: DocumentTemplate }>(`/c/${company.public_id}/document-templates/${template.id}`, "PATCH");
  const available = new Set(catalog.data?.sources[source] ?? []);
  const fields = (catalog.data?.fields ?? []).filter((f) => !f.source || available.has(f.source));
  const tables = (catalog.data?.tables ?? []).filter((f) => available.has(f.source));
  const used = [...new Set([...content.matchAll(/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/g)].map((m) => m[1] ?? ""))];

  function insert(code: string) {
    const element = area.current;
    const start = element?.selectionStart ?? content.length;
    const end = element?.selectionEnd ?? content.length;
    setContent(content.slice(0, start) + code + content.slice(end));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await save.run({
      title,
      kind_id: kindId,
      source,
      language,
      content,
      required_fields: required.filter((c) => used.includes(c)),
      signers,
      expected_version: template.version,
    });
    if (result) await onSaved();
  }

  return (
    <Card>
      <form className="stack" onSubmit={submit}>
        <div className="row">
          <Field label={t("documents.title")}>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t("documents.kind")}>
            <select value={kindId} onChange={(e) => setKindId(e.target.value)}>
              {(kinds.data?.kinds ?? []).map((k) => (
                <option key={k.id} value={k.id}>
                  {kindName(k)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("documents.source")}>
            <select value={source} onChange={(e) => setSource(e.target.value as DocumentTemplate["source"])}>
              {SOURCES.map((x) => (
                <option key={x} value={x}>
                  {t(`documents.source_${x}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("documents.language")}>
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="">—</option>
              <option value="ru">RU</option>
              <option value="en">EN</option>
              <option value="th">TH</option>
            </select>
          </Field>
        </div>
        <Field label={t("documents.content")} hint={t("documents.content_hint")}>
          <textarea ref={area} rows={18} value={content} onChange={(e) => setContent(e.target.value)} style={{ fontFamily: "monospace" }} />
        </Field>
        <Field label={t("documents.insert_field")}>
          <select value="" onChange={(e) => e.target.value && insert(e.target.value)}>
            <option value="">—</option>
            {fields.map((f) => (
              <option key={f.code} value={`{{${f.code}}}`}>
                {fieldLabel(f.code, t)} · {`{{${f.code}}}`}
              </option>
            ))}
            {tables.map((f) => (
              <option key={f.code} value={`\n{{table:${f.code}}}\n`}>
                {fieldLabel(f.code, t)} · {`{{table:${f.code}}}`}
              </option>
            ))}
          </select>
        </Field>
        {used.length ? (
          <Field label={t("documents.required_fields")} hint={t("documents.required_hint")}>
            <div className="toggle-grid">
              {used.map((code) => (
                <label key={code} className="small">
                  <input
                    type="checkbox"
                    checked={required.includes(code)}
                    onChange={() => setRequired(required.includes(code) ? required.filter((x) => x !== code) : [...required, code])}
                  />{" "}
                  {fieldLabel(code, t)} <span className="muted">{`{{${code}}}`}</span>
                </label>
              ))}
            </div>
          </Field>
        ) : null}
        <Field label={t("documents.signers")}>
          <div className="choice-row">
            {(["company", "client", "counterparty"] as const).map((x) => (
              <label key={x} className="small">
                <input type="checkbox" checked={Boolean(signers[x])} onChange={() => setSigners({ ...signers, [x]: !signers[x] })} /> {t(`documents.signer_${x}`)}
              </label>
            ))}
          </div>
        </Field>
        <ErrorMessage error={save.error ?? copy.error ?? archive.error} />
        {can("documents.templates") ? (
          <div className="actions">
            <button type="submit" disabled={save.pending || !title.trim()}>
              {t("common.save")}
            </button>
            <button type="button" className="secondary" disabled={copy.pending} onClick={() => void copy.copyOf(template.id)}>
              {t("documents.copy_template")}
            </button>
            {template.state === "archived" ? (
              <button type="button" className="secondary" disabled={archive.pending} onClick={() => void archive.set(template, false)}>
                {t("documents.restore_template")}
              </button>
            ) : (
              <button type="button" className="secondary" onClick={() => setRemoving(true)}>
                {t("documents.delete_template")}
              </button>
            )}
          </div>
        ) : null}
      </form>
      {removing ? (
        <RemoveTemplate template={template} onClose={() => setRemoving(false)} onDone={() => navigate(companyPath(company, "/documents/templates?tab=own"))} />
      ) : null}
    </Card>
  );
}

const TEMPLATE_SOURCE: Record<string, string> = {
  rental: "rental",
  order: "order",
  service_operation: "service_operation",
  delivery: "delivery",
  client: "client",
  vehicle: "vehicle",
  // § 18.1.1, § 18.1.6 (block 16 B): documents of a counterparty and settlement documents.
  counterparty: "counterparty",
  payment: "payment",
};

/** A document made by a template for a card: preview with the fields without data, then the
 * document with the values fixed (§ 18.2.1, § 18.2.4). */
export function MakeDocument({
  objectType,
  objectId,
  onDone,
  asked = false,
}: {
  objectType: string;
  objectId: string;
  onDone: () => Promise<void>;
  /** The form is opened by a button: with no template to make the document by, a small window
   * says so in place of an empty choice (customer's remark of 21.12.2026). */
  asked?: boolean;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const navigate = useNavigate();
  const can = useCan();
  const list = useTemplates();
  const source = TEMPLATE_SOURCE[objectType];
  const fitting = (list.data?.templates ?? []).filter((x) => x.source === source && x.state === "active");
  const { languages, language, setLanguage } = useTemplateLanguage(fitting);
  const options = inLanguage(fitting, language);
  const [noneShown, setNoneShown] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [preview, setPreview] = useState<{ html: string; missing_required: string[]; missing_optional: string[] } | null>(null);
  const show = useCommand<Record<string, unknown>, { html: string; missing_required: string[]; missing_optional: string[] }>(`/c/${company.public_id}/documents/preview`);
  const make = useCommand<Record<string, unknown>, { document: CompanyDocument }>(`/c/${company.public_id}/documents/from-template`);
  if (!source) return null;
  // With no template to make the document by, a small window in the middle says so, wherever
  // the document is asked for (customer's remarks of 21.12.2026). Where the form stands on the
  // page by itself, its button opens the window; «To the templates» is only for the one who
  // may keep them; the buttons stand in the middle — «OK», then «To the templates».
  if (list.data && options.length === 0) {
    const closeNone = () => (asked ? void onDone() : setNoneShown(false));
    return (
      <>
        {asked ? null : (
          <div className="actions">
            <button type="button" className="secondary" onClick={() => setNoneShown(true)}>
              {t("documents.make")}
            </button>
          </div>
        )}
        {asked || noneShown ? (
          <Modal centered title={t("documents.no_template_title")} onClose={closeNone}>
            <p style={{ marginTop: 0 }}>{t(can("documents.templates") ? "documents.no_template_own" : "documents.no_template_ask")}</p>
            <div className="actions centered-actions">
              <button type="button" onClick={closeNone}>
                {t("calendar.ok")}
              </button>
              {can("documents.templates") ? (
                <Link className="button secondary" to={companyPath(company, "/documents/templates")}>
                  {t("documents.no_template_open")}
                </Link>
              ) : null}
            </div>
          </Modal>
        ) : null}
      </>
    );
  }

  async function look(id: string) {
    setTemplateId(id);
    setPreview(null);
    if (!id) return;
    const result = await show.run({ template_id: id, source_id: objectId });
    if (result) setPreview(result);
  }

  // The chosen starting template stays chosen, in the other language, with its preview.
  async function turnTo(code: string) {
    setLanguage(code);
    const other = translationOf(fitting, templateId, code);
    if (other && other.id !== templateId) await look(other.id);
  }

  async function create() {
    const result = await make.run({ template_id: templateId, source_id: objectId });
    if (result) {
      await onDone();
      navigate(companyPath(company, `/documents/${result.document.id}`));
    }
  }

  return (
    <Card title={t("documents.make")}>
      <div className="row">
        <Field label={t("documents.template")}>
          <select value={templateId} onChange={(e) => void look(e.target.value)}>
            <option value="">—</option>
            {options.map((x) => (
              <option key={x.id} value={x.id}>
                {templateName(x, language)}
              </option>
            ))}
          </select>
        </Field>
        <TemplateLanguageField languages={languages} value={language} onChange={(code) => void turnTo(code)} />
      </div>
      {preview ? (
        <>
          {preview.missing_required.length ? (
            <p className="alert error">
              {t("documents.missing_required")} {preview.missing_required.map((c) => fieldLabel(c, t)).join(", ")}
            </p>
          ) : null}
          {preview.missing_optional.length ? (
            <p className="alert warn">
              {t("documents.missing_optional")} {preview.missing_optional.map((c) => fieldLabel(c, t)).join(", ")}
            </p>
          ) : null}
          <TemplateOutline html={preview.html} />
          <div className="actions">
            <button type="button" disabled={make.pending || preview.missing_required.length > 0} onClick={() => void create()}>
              {t("documents.make_button")}
            </button>
          </div>
        </>
      ) : null}
      <ErrorMessage error={show.error ?? make.error} />
    </Card>
  );
}

/** The content of a document by itself, for printing or saving as PDF from the browser
 * (decision Р-1). */
export function DocumentPrintPage() {
  const { t } = useTranslation();
  const { id, version } = useParams();
  const company = useCompany();
  const query = useApi<{ document: CompanyDocument }>(["document", company.public_id, id], `/c/${company.public_id}/documents/${id}`, Boolean(id));
  const d = query.data?.document;
  if (query.isLoading) return <Loading />;
  if (!d) return <ErrorMessage error={query.error instanceof ApiError ? query.error : null} />;
  const chosen = (d.versions ?? []).find((v) => String(v.number) === version) ?? d.versions?.[0];
  return (
    <div className="page print-page">
      <div className="actions no-print">
        <Link to={companyPath(company, `/documents/${d.id}`)}>← {d.title}</Link>
        <button type="button" onClick={() => window.print()}>
          {t("documents.print")}
        </button>
      </div>
      <div className="document-content" dangerouslySetInnerHTML={{ __html: chosen?.content ?? "" }} />
      {chosen ? <VersionSignatures documentId={d.id} version={chosen.number} /> : null}
    </div>
  );
}
