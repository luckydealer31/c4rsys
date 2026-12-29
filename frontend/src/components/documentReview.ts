/** What a document that was read offers for a card or an inspection (ТЗ § 25.9.4, stage 3) and
 * what the employee has chosen of it. */
export type FieldStatus = "proved" | "check" | "error" | "unread";
export type FieldRead = { name: string; value: string; current: string; status: FieldStatus; code: string };
/** `whole` — the data of one document: all of them are written or none. */
/** `title` — which of several of the kind it is: «Oil change» of the group «work_1». */
export type ReviewGroup = { name: string; fields: FieldRead[]; whole: boolean; chosen: boolean; title: string };
export type Review = {
  groups: ReviewGroup[];
  warnings: { code: string; value: string }[];
  version: number;
  keepable: boolean;
  /** The values a field is chosen from; an empty name — a value the interface names itself. */
  options: Record<string, { code: string; name: string }[]>;
  /** What the document says that is not written anywhere. */
  notes: { code: string; value: string }[];
  /** Whom the document names, when it names several; an empty `variant` — not chosen yet. */
  variants: { code: string; name: string }[];
  variant: string;
};
export type ReadingState = "queued" | "reading" | "ready" | "failed" | "applied" | "cancelled";
export type DocumentReading = {
  id: string;
  task: string;
  target_type: string;
  target_id: string;
  file_id: string;
  file_name: string;
  state: ReadingState;
  error: string;
  created_at: string;
  review: Review | null;
};

/** The value of a field and whether it is written, by «group.field»; of a whole group the mark
 * stands at the group. */
export type Draft = { values: Record<string, string>; taken: Record<string, boolean> };

/** The groups «work_1», «work_2» are of one kind. */
export const kindOf = (group: string) => group.replace(/_\d+$/, "");

export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const FOREIGN = new Set(["person_other", "vin_other", "plate_other"]);
export const seemsForeign = (review: Review) => review.warnings.some((w) => FOREIGN.has(w.code));

/** Filled in by itself is only what the card does not have: a value of the card is replaced by a
 * choice of the employee. A value that contradicts something is never chosen, and of a document
 * that seems to be of another person or vehicle nothing is. */
export function firstDraft(review: Review): Draft {
  const own = !seemsForeign(review);
  const draft: Draft = { values: {}, taken: {} };
  for (const group of review.groups) {
    if (group.whole) draft.taken[group.name] = own && group.chosen;
    for (const field of group.fields) {
      const key = `${group.name}.${field.name}`;
      draft.values[key] = field.value;
      if (!group.whole) draft.taken[key] = own && field.value !== "" && field.current === "" && field.status !== "error";
    }
  }
  return draft;
}

/** The fields shown for a check: those that were read and differ from the card. */
export function toCheck(group: ReviewGroup): FieldRead[] {
  return group.whole ? group.fields : group.fields.filter((f) => f.value !== "" && !same(f.value, f.current));
}

/** The body of the command: only what is chosen. */
export function chosenGroups(review: Review, draft: Draft): Record<string, Record<string, string>> {
  const groups: Record<string, Record<string, string>> = {};
  for (const group of review.groups) {
    const shown = toCheck(group);
    const fields = shown.filter((f) => draft.taken[group.whole ? group.name : `${group.name}.${f.name}`]);
    if (fields.length) {
      groups[group.name] = Object.fromEntries(fields.map((f) => [f.name, (draft.values[`${group.name}.${f.name}`] ?? "").trim()]));
    }
  }
  return groups;
}
