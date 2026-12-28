import { describe, expect, it } from "vitest";

import { basicOf, chosenKinds, isBasic, marked, offered, type DataSection } from "./appData";

const code = (name: string, group: string, within: string | null = null) =>
  ({ code: name, type: "text", example: "", values: [], group, within }) as DataSection["codes"][number];
const section = (data: string, module: string | null, codes: DataSection["codes"]) =>
  ({ name: data, data, module, states: [], codes }) as DataSection;

const clients = section("clients", null, [
  code("client.id", "always"),
  code("client.full_name", "main"),
  code("client.phone", "contacts"),
  code("client.debt", "money"),
]);
const papers = section("client_documents", null, [code("client.id", "always"), code("client.birth_date", "documents")]);
const service = section("service", "service", [
  code("service.id", "always"),
  code("service.works", "main"),
  code("service.works.price", "money", "service.works"),
]);
const all = [clients, papers, service];

describe("the data an application may read", () => {
  it("has money and documents apart from the basic fields", () => {
    expect(basicOf(clients)).toEqual(["client.full_name", "client.phone"]);
    expect(basicOf(papers)).toEqual(["client.birth_date"]);
    expect(isBasic(clients, ["client.phone", "client.full_name"])).toBe(true);
    expect(isBasic(clients, ["client.phone", "client.debt"])).toBe(false);
  });

  it("offers only the modules of the company and what is read already", () => {
    const names = (value: Parameters<typeof offered>[2], modules: string[]) =>
      offered(all, modules, value).map((one) => one.data);
    expect(names({}, ["rental"])).toEqual(["clients", "client_documents"]);
    expect(names({}, ["service"])).toContain("service");
    expect(names({ service: ["service.works"] }, [])).toContain("service");
  });

  it("keeps a price with its works and the documents with the clients", () => {
    const priced = marked({}, service, ["service.works.price"], true);
    expect(priced).toEqual({ service: ["service.works", "service.works.price"] });
    expect(marked(priced, service, ["service.works"], false)).toEqual({});
    const both = marked(marked({}, clients, ["client.phone"], true), papers, ["client.birth_date"], true);
    expect(chosenKinds(all, both)).toEqual(["clients", "client_documents"]);
    expect(marked(both, clients, ["client.phone"], false)).toEqual({});
  });
});
