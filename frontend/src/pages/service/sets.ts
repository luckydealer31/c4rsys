import type { ServiceWork, ServiceWorkGroup, ServiceWorkSet } from "../../api/types";

/** The works chosen for an operation and the sets some of them were chosen by. */
export type Choice = { works: string[]; sets: string[] };

export const NOTHING_CHOSEN: Choice = { works: [], sets: [] };

/** The works of a set that can be added now: an archived one is not offered. */
export function worksOfSet(set: ServiceWorkSet): string[] {
  return set.lines.filter((line) => line.work_state === "active").map((line) => line.work_id);
}

/** A set none of whose works is left is not a chosen one any more. */
function kept(works: string[], chosen: string[], sets: ServiceWorkSet[]): Choice {
  return {
    works,
    sets: chosen.filter((id) => {
      const set = sets.find((s) => s.id === id);
      return set !== undefined && worksOfSet(set).some((work) => works.includes(work));
    }),
  };
}

export function toggleWork(choice: Choice, sets: ServiceWorkSet[], id: string): Choice {
  const works = choice.works.includes(id) ? choice.works.filter((x) => x !== id) : [...choice.works, id];
  return kept(works, choice.sets, sets);
}

/** A pressed set chooses all its works; pressed again, it takes them back, except those of
 * another chosen set. */
export function toggleSet(choice: Choice, sets: ServiceWorkSet[], set: ServiceWorkSet): Choice {
  const own = worksOfSet(set);
  if (!choice.sets.includes(set.id)) {
    return { works: [...choice.works, ...own.filter((id) => !choice.works.includes(id))], sets: [...choice.sets, set.id] };
  }
  const others = choice.sets.filter((id) => id !== set.id);
  const held = sets.filter((s) => others.includes(s.id)).flatMap(worksOfSet);
  return kept(
    choice.works.filter((id) => !own.includes(id) || held.includes(id)),
    others,
    sets,
  );
}

export type GroupOfWorks = { id: string | null; name: string | null; works: ServiceWork[] };

/** The works under the names of their groups; those without a group stand last. An empty group is
 * not shown where a work is chosen. */
export function groupWorks(works: ServiceWork[], groups: ServiceWorkGroup[]): GroupOfWorks[] {
  const known = new Set(groups.map((g) => g.id));
  return [
    ...groups.map((g): GroupOfWorks => ({ id: g.id, name: g.name, works: works.filter((w) => w.group_id === g.id) })),
    { id: null, name: null, works: works.filter((w) => w.group_id === null || !known.has(w.group_id)) },
  ].filter((g) => g.works.length > 0);
}

export type Offer = { give: number; free: number };

/** What each part can be given: its usual quantity, or what is left on the warehouse after the
 * rows above it (§ 11.8.3). */
export function offered(
  rows: { key: string; item_id: string; quantity: string }[],
  free: Record<string, number>,
): Record<string, Offer> {
  const left = { ...free };
  const result: Record<string, Offer> = {};
  for (const row of rows) {
    const there = left[row.item_id] ?? 0;
    const give = Math.min(Number(row.quantity), there);
    left[row.item_id] = Math.round((there - give) * 100) / 100;
    result[row.key] = { give, free: there };
  }
  return result;
}
