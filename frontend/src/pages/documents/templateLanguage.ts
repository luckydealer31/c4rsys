/** The language of the starting templates (customer's decision of 23.12.2026). A starting template
 * is kept in every language it is translated into. It is offered in the language of the
 * interface; one without such a translation — in English. The language is changed by hand where
 * templates are looked at and where a document is made. The languages are taken from the
 * templates themselves, so a new translation needs no change here. */
import type { DocumentTemplate } from "../../api/types";

const MASTER = "en";

/** The languages the starting templates exist in. */
export function languagesOf(templates: DocumentTemplate[]): string[] {
  return [...new Set(templates.filter((x) => x.system && x.language).map((x) => x.language))].sort();
}

export function defaultLanguage(languages: string[], ui: string): string {
  const wanted = ui.slice(0, 2);
  if (languages.includes(wanted)) return wanted;
  return languages.includes(MASTER) ? MASTER : (languages[0] ?? MASTER);
}

/** Each starting template once: in the language, or in English when it is not translated. The
 * company's own templates stay as they are: each is one text in the language it was written in. */
export function inLanguage(templates: DocumentTemplate[], language: string): DocumentTemplate[] {
  const rank = (x: DocumentTemplate) => (x.language === language ? 2 : x.language === MASTER ? 1 : 0);
  const best = new Map<string, DocumentTemplate>();
  for (const x of templates) {
    if (!x.system) continue;
    const found = best.get(x.code ?? x.id);
    if (!found || rank(x) > rank(found)) best.set(x.code ?? x.id, x);
  }
  return templates.filter((x) => !x.system || best.get(x.code ?? x.id) === x);
}

/** The same starting template in another language; a template of the company is itself. */
export function translationOf(templates: DocumentTemplate[], id: string, language: string): DocumentTemplate | undefined {
  const chosen = templates.find((x) => x.id === id);
  if (!chosen?.system) return chosen;
  return inLanguage(templates.filter((x) => x.system && x.code === chosen.code), language)[0];
}
