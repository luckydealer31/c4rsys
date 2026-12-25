import type { TFunction } from "i18next";

import type { FitKind, FitLine, FitUsed, ServiceFit, ServiceJob, Vehicle } from "../../api/types";

/** A model as the reference names it; the years and the engine are of an entry. */
export type ModelName = Pick<ServiceFit, "vehicle_type" | "make" | "model">;

export function fitName(fit: Pick<ServiceFit, "make" | "model">): string {
  return `${fit.make} ${fit.model}`.trim();
}

/** For which vehicles of the model: the years and the engine; empty — for all of them. */
export function fitTerms(fit: Pick<ServiceFit, "year_from" | "year_to" | "engine_volume_cc">, t: TFunction): string {
  const { year_from: from, year_to: to, engine_volume_cc: volume } = fit;
  const years =
    from && to ? (from === to ? String(from) : `${from}–${to}`) : from ? t("fit.from_year", { year: from }) : to ? t("fit.to_year", { year: to }) : "";
  return [years, volume ? t("fit.volume", { volume }) : ""].filter(Boolean).join(" · ");
}

export function lineName(line: Pick<FitLine, "kind" | "name">, t: TFunction): string {
  return line.kind ? t(`fit.kind_${line.kind}`) : line.name;
}

/** Everything written about a model, for the search: «which models take this filter». */
export function fitText(fit: ServiceFit, t: TFunction): string {
  return [fitName(fit), ...fit.lines.flatMap((line) => [lineName(line, t), line.note, ...line.items.map((i) => i.name)])].join(" ").toLowerCase();
}

/** As the server compares names: without the case, spaces and signs. */
export function nameKey(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

const modelKey = (m: ModelName) => [m.make, m.model].map(nameKey).join("/");

/** The models of the vehicles of the company nothing is written about, the most numerous first. */
export function modelsWithout(vehicles: Vehicle[], fits: ServiceFit[]): (ModelName & { count: number })[] {
  const known = fits.filter((f) => f.state === "active").map((f) => ({ key: modelKey(f), type: f.vehicle_type }));
  const found = new Map<string, ModelName & { count: number }>();
  for (const { state, characteristics: c } of vehicles) {
    if (state !== "active" || !nameKey(c.make_name) || !nameKey(c.model_name)) continue;
    const model = { vehicle_type: c.vehicle_type, make: c.make_name.trim(), model: c.model_name.trim() };
    const key = modelKey(model);
    if (known.some((k) => k.key === key && (!k.type || !model.vehicle_type || k.type === model.vehicle_type))) continue;
    const at = `${model.vehicle_type}/${key}`;
    const row = found.get(at);
    if (row) row.count += 1;
    else found.set(at, { ...model, count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count || fitName(a).localeCompare(fitName(b)));
}

const FRONT = /передн|front|หน้า/iu;
const REAR = /задн|rear|back|หลัง/iu;

/** The kind named in the name of an item; the more exact names go before the general ones. */
const NAMED: [string, RegExp, RegExp?][] = [
  ["oil_filter", /масл\p{L}*.*фильтр|фильтр.*масл|oil\s*filter|กรองน้ำมันเครื่อง/iu],
  ["air_filter", /воздуш\p{L}*.*фильтр|фильтр.*воздуш|air\s*filter|กรองอากาศ/iu],
  ["cabin_filter", /салон\p{L}*.*фильтр|фильтр.*салон|cabin\s*filter|กรองแอร์/iu],
  ["fuel_filter", /топлив\p{L}*.*фильтр|фильтр.*топлив|fuel\s*filter|กรองน้ำมันเชื้อเพลิง/iu],
  ["spark_plugs", /свеч[аиуе]|spark\s*plug|หัวเทียน/iu],
  ["transmission_oil", /трансмисс|редуктор|gear\s*oil|transmission|(^|\s)atf(\s|$)|น้ำมันเกียร์/iu],
  ["fork_oil", /вилочн|масл\p{L}*.*вилк|fork\s*oil/iu],
  ["brake_fluid", /тормозн\p{L}*\s*жидк|brake\s*fluid|(^|\s)dot\s*[345]|น้ำมันเบรก/iu],
  ["coolant", /антифриз|тосол|охлажда|coolant|antifreeze|หล่อเย็น/iu],
  ["brake_pads_front", /колодк|brake\s*pad|ผ้าเบรก/iu, FRONT],
  ["brake_pads_rear", /колодк|brake\s*pad|ผ้าเบรก/iu, REAR],
  ["brake_discs", /тормозн\p{L}*\s*диск|диск\p{L}*\s*тормозн|brake\s*dis[ck]|จานเบรก/iu],
  ["timing_belt", /(^|\s)грм|timing\s*belt|ไทม์มิ่ง/iu],
  ["cvt_belt", /ремень.*вариатор|cvt\s*belt/iu],
  ["drive_belt", /приводн\p{L}*\s*рем|ремень\s*приводн|drive\s*belt/iu],
  ["chain_sprockets", /(^|\s)цепь|зв[её]зд|chain|sprocket/iu],
  ["battery", /аккумулятор|(^|\s)акб|battery|แบตเตอรี่/iu],
  ["tyre_front", /шин[аы]|покрышк|ty?i?re(\s|$)/iu, FRONT],
  ["tyre_rear", /шин[аы]|покрышк|ty?i?re(\s|$)/iu, REAR],
  ["wipers", /дворник|стеклоочист|wiper/iu],
  ["bulbs", /ламп[аоы]|bulb/iu],
  ["engine_oil", /масло|engine\s*oil|motor\s*oil|\d+w-?\d+|น้ำมันเครื่อง/iu],
];

/** What an item is: by its name, else by its work when it is the only item of that work. A guess,
 * shown before it is saved. */
export function guessKind(item: FitUsed, used: FitUsed[], kinds: FitKind[]): string {
  const named = NAMED.find(([, what, where]) => what.test(item.name) && (!where || where.test(item.name)));
  if (named) return kinds.some((k) => k.code === named[0]) ? named[0] : "";
  if (used.filter((u) => u.job_id === item.job_id).length > 1) return "";
  const [own, another] = kinds.filter((k) => k.system_works[0] === item.system_work);
  return own && !another ? own.code : "";
}

/** What the works were given and no entry of the model has. */
export function notWritten(fits: ServiceFit[], used: FitUsed[]): FitUsed[] {
  const known = new Set(fits.flatMap((f) => f.lines.flatMap((line) => line.items.map((i) => i.item_id))));
  return used.filter((u, i) => u.active && !known.has(u.item_id) && used.findIndex((x) => x.item_id === u.item_id) === i);
}

/** The lines with these items added: to the line of the kind, or under the name of the item. */
export function withUsed(lines: FitLine[], used: FitUsed[], kinds: FitKind[]): FitLine[] {
  const result = lines.map((line) => ({ ...line, items: [...line.items] }));
  for (const { item_id, name, unit, individual, active, quantity, ...rest } of used) {
    const item = { item_id, name, unit, individual, active, quantity };
    const kind = guessKind({ ...item, ...rest }, used, kinds);
    const line = kind ? result.find((x) => x.kind === kind) : undefined;
    if (line) line.items.push(item);
    else result.push({ kind, name: kind ? "" : name.slice(0, 100), note: "", items: [item] });
  }
  return result;
}

const WAITING: ServiceJob["state"][] = ["planned", "in_progress"];
const DROPPED: ServiceJob["state"][] = ["cancelled", "terminated"];

export function waitingJobs(jobs: ServiceJob[]): ServiceJob[] {
  return jobs.filter((job) => WAITING.includes(job.state));
}

const worksOf = (line: FitLine, kinds: FitKind[]) => kinds.find((k) => k.code === line.kind)?.system_works ?? [];

/** Whether a line is about a work of the operation. */
export function isAbout(line: FitLine, jobs: ServiceJob[], kinds: FitKind[]): boolean {
  const works = worksOf(line, kinds);
  return jobs.some((job) => !DROPPED.includes(job.state) && job.system_work !== null && works.includes(job.system_work));
}

export type FitRow = {
  key: string;
  line: FitLine;
  item_id: string;
  name: string;
  unit: FitLine["items"][number]["unit"];
  individual: boolean;
  quantity: string;
  /** The work of the operation it is for. */
  owner: string;
  /** Ticked at once: the usual item of a line, for the work this thing is for. */
  on: boolean;
  /** A work of the operation has it already. */
  here: boolean;
};

/** What can be taken by the entries of a model for the works that are not done yet. */
export function rowsToTake(fits: ServiceFit[], jobs: ServiceJob[], used: FitUsed[], kinds: FitKind[]): FitRow[] {
  const waiting = waitingJobs(jobs);
  const first = waiting[0];
  if (!first) return [];
  const taken = new Set(used.map((u) => u.item_id));
  const ticked = new Set<string>();
  return fits.flatMap((fit) =>
    fit.lines.flatMap((line, n) => {
      const works = worksOf(line, kinds);
      const own = waiting.find((job) => job.system_work !== null && job.system_work === works[0]);
      const near = own ?? waiting.find((job) => job.system_work !== null && works.includes(job.system_work));
      // «Tyre replacement» is of the front or of the rear one: nothing is ticked by itself.
      const sure = own !== undefined && kinds.filter((k) => k.system_works[0] === works[0]).length === 1;
      const items = line.items.filter((i) => i.active);
      const has = items.some((i) => taken.has(i.item_id));
      return items.map((i, at): FitRow => {
        const on = sure && at === 0 && !has && !ticked.has(line.kind);
        if (on) ticked.add(line.kind);
        return {
          key: `${fit.id}:${n}:${i.item_id}`,
          line,
          item_id: i.item_id,
          name: i.name,
          unit: i.unit,
          individual: i.individual,
          quantity: i.quantity,
          owner: (near ?? first).id,
          on,
          here: taken.has(i.item_id),
        };
      });
    }),
  );
}
