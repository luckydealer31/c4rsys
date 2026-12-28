import { useApi } from "../../api/queries";
import type { AppData, AppDataChoice, DataReference } from "../../api/types";

/** What an application of the company's own may read (§ 25.7.5; customer's decisions of
 * 28.12.2026): first the kinds of data with their basic fields, then, under «More», every field.
 * The fields come from the reference of the server, so a module c4rsys gets later brings its own
 * line here by itself. */
export type DataSection = DataReference["sections"][number];

export function useDataReference() {
  return useApi<DataReference>(["data-reference"], "/v1/reference");
}

/** The fields one may choose; the id of a record comes always. */
export const fieldsOf = (section: DataSection) => section.codes.filter((one) => one.group !== "always");

/** What a kind of data is chosen with: everything but documents and money. The documents of
 * clients are nothing else, so they are chosen whole. */
export function basicOf(section: DataSection): string[] {
  const fields = fieldsOf(section);
  const basic = fields.filter((one) => one.group === "main" || one.group === "contacts");
  return (basic.length ? basic : fields).map((one) => one.code);
}

export const isBasic = (section: DataSection, codes: readonly string[]) => {
  const basic = basicOf(section);
  return basic.length === codes.length && basic.every((code) => codes.includes(code));
};

/** The kinds this company has: a module that is switched off is not offered, unless the
 * application reads its data already. */
export const offered = (sections: DataSection[], modules: readonly string[] | undefined, value: AppDataChoice) =>
  sections.filter((one) => !one.module || !modules || modules.includes(one.module) || value[one.data]?.length);

/** Marks fields or takes the marks away. The price of a work is a part of the works: it brings
 * them and goes with them. The documents of clients go with the clients. */
export function marked(
  value: AppDataChoice,
  section: DataSection,
  codes: readonly string[],
  on: boolean,
): AppDataChoice {
  const chosen = new Set(value[section.data] ?? []);
  for (const code of codes) {
    if (on) {
      chosen.add(code);
      const within = section.codes.find((one) => one.code === code)?.within;
      if (within) chosen.add(within);
    } else {
      chosen.delete(code);
      for (const one of section.codes) if (one.within === code) chosen.delete(one.code);
    }
  }
  const left = section.codes.filter((one) => chosen.has(one.code)).map((one) => one.code);
  const next: AppDataChoice = { ...value, [section.data]: left };
  return Object.fromEntries(
    Object.entries(next).filter(([data, one]) => one.length && (data !== "client_documents" || next.clients?.length)),
  );
}

/** The chosen kinds in the order of the reference. */
export const chosenKinds = (sections: DataSection[], value: AppDataChoice): AppData[] =>
  sections.filter((one) => value[one.data]?.length).map((one) => one.data);
