import { useTranslation } from "react-i18next";

import type { ServiceOperation } from "../../api/types";
import { useTagMatch } from "../tags/Tags";
import { executorsOf } from "./board";
import type { BoardFacts } from "./OperationBoard";
import { waitsShown } from "./waitRules";

/** Whether an operation fits the search of the section (customer's decision of 17.11.2026): by
 * what is said of it and by a tag. The board and the list find by the same words. */
export function useOperationSearch(q: string, facts: BoardFacts): (op: ServiceOperation) => boolean {
  const { t } = useTranslation();
  const tagged = useTagMatch("service_operation");
  const needle = q.trim().toLowerCase();
  return (op) =>
    !needle ||
    [
      op.number,
      op.vehicle_name,
      op.reason,
      op.order_number,
      op.post_name,
      op.counterparty_name,
      facts.plateOf(op),
      facts.clientOf(op),
      ...executorsOf(op),
      ...waitsShown(op).flatMap((wait) => [t(`service.wait_${wait.kind}`), wait.comment]),
    ].some((word) => word !== null && word !== undefined && String(word).toLowerCase().includes(needle)) ||
    tagged(op.id, q);
}
