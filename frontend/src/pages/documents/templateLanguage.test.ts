import { describe, expect, it } from "vitest";

import type { DocumentTemplate } from "../../api/types";
import { defaultLanguage, inLanguage, languagesOf, translationOf } from "./templateLanguage";

function template(id: string, code: string | null, language: string): DocumentTemplate {
  return {
    id,
    code,
    language,
    system: code !== null,
    version: 1,
    title: id,
    kind_id: "k",
    source: "rental",
    content: "",
    required_fields: [],
    signers: {},
    state: "active",
    template_version: 1,
  };
}

// The act is not translated into French yet; the company has its own text without a language.
const all = [
  template("contract-en", "contract", "en"),
  template("contract-fr", "contract", "fr"),
  template("contract-ru", "contract", "ru"),
  template("act-en", "act", "en"),
  template("act-ru", "act", "ru"),
  template("own", null, ""),
];
const ids = (items: DocumentTemplate[]) => items.map((x) => x.id);

describe("the language of the starting templates", () => {
  it("is the language of the interface, or English", () => {
    const languages = languagesOf(all);
    expect(languages).toEqual(["en", "fr", "ru"]);
    expect(defaultLanguage(languages, "ru-RU")).toBe("ru");
    expect(defaultLanguage(languages, "th")).toBe("en");
    expect(defaultLanguage([], "ru")).toBe("en");
  });

  it("shows each starting template once and the company's own always", () => {
    expect(ids(inLanguage(all, "ru"))).toEqual(["contract-ru", "act-ru", "own"]);
  });

  it("gives English in place of a missing translation", () => {
    expect(ids(inLanguage(all, "fr"))).toEqual(["contract-fr", "act-en", "own"]);
    expect(ids(inLanguage(all, "th"))).toEqual(["contract-en", "act-en", "own"]);
  });

  it("finds the same template in another language", () => {
    expect(translationOf(all, "act-ru", "en")?.id).toBe("act-en");
    expect(translationOf(all, "act-ru", "fr")?.id).toBe("act-en");
    expect(translationOf(all, "own", "en")?.id).toBe("own");
    expect(translationOf(all, "gone", "en")).toBeUndefined();
  });
});
