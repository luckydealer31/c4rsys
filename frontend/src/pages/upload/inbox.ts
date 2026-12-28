/** What the server tells of a document uploaded without a place, and where its actions lead. */
import type { DocumentReading, ReadingState } from "../../components/documentReview";

export type Target = { type: string; id: string; label: string; by: string[]; differs: string[] };
export type Step = {
  state: "started" | "done" | ReadingState;
  /** The reading into the record; null when it may not be shown any more. */
  reading: DocumentReading | null;
  file_id: string | null;
  made: { type: string; id: string; label: string } | null;
};
export type Offer = {
  action: string;
  way: "read" | "open" | "make" | "go";
  blocked: "" | "no_right" | "needs_record";
  /** The action that adds the record this one waits for. */
  after: string;
  /** The kinds of the search another record may be chosen from. */
  searched: string[];
  target: Target | null;
  step: Step | null;
};
export type InboxDocument = {
  id: string;
  file_id: string;
  file_name: string;
  state: ReadingState;
  error: string;
  created_at: string;
  kind: string;
  found: { code: string; value: string }[];
  offers: Offer[];
  repeated_at: string | null;
};

export const TYPE_OF_HIT: Record<string, string> = { vehicle: "vehicle_card" };

export const actionKey = (offer: Offer) => `${offer.action}:${offer.target?.type ?? ""}:${offer.target?.id ?? ""}`;
export const doneCount = (document: InboxDocument) => document.offers.filter((o) => o.step?.state === "done").length;

/** The page of a record; empty — it has none of its own. */
export function recordPath(type: string, id: string): string {
  switch (type) {
    case "vehicle_card":
      return `/vehicles/${id}`;
    case "client":
      return `/clients/${id}`;
    case "counterparty":
      return `/clients/counterparties/${id}`;
    case "investor":
      return `/clients/investors/${id}`;
    case "service_operation":
      return `/service/operations/${id}`;
    case "receipt":
      return `/warehouse/receipts/${id}`;
    case "inspection":
      return `/inspections/${id}`;
    default:
      return "";
  }
}

/** The form an action opens: with the file, or with the record it is for. */
export function formPath(action: string, id: string): string {
  switch (action) {
    case "new_vehicle":
      return `/vehicles/new?paper=${id}`;
    case "new_card":
      return `/clients/contact/new?paper=${id}`;
    case "new_receipt":
      return `/warehouse/receipts/new?document=${id}`;
    case "add_vehicle":
      return "/vehicles/new";
    case "new_operation":
      return `/service/operations/new?vehicle=${id}&external=1`;
    case "inspection":
      return recordPath("inspection", id);
    default:
      return "";
  }
}
