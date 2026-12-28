import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";

import type { ServiceOperation, ServiceWait } from "../../api/types";
import { useCommand } from "../../api/useCommand";
import { ErrorMessage, Field, Modal } from "../../components/ui";
import { useCompany } from "../../layout/CompanyShell";
import { useOperationRefresh } from "./hooks";
import { chosenWaits, sameWaits, WAIT_KINDS, type WaitKind } from "./waitRules";

/** The marks with their comments; `sinceOf` adds the day each was put. */
export function WaitLines({
  waits,
  sinceOf,
}: {
  waits: (Pick<ServiceWait, "kind" | "comment"> & { since?: string })[];
  sinceOf?: (since: string) => string;
}) {
  const { t } = useTranslation();
  return waits.map((wait) => (
    <span key={wait.kind} className="wait-line">
      <span className="badge warn">{t(`service.wait_${wait.kind}`)}</span>
      {wait.comment ? <span className="wait-comment">{wait.comment}</span> : null}
      {sinceOf && wait.since ? <span className="muted small wait-since">{sinceOf(wait.since)}</span> : null}
    </span>
  ));
}

/** The marks are put and taken off by an employee (customer's decision of 26.12.2026); they
 * change neither the state nor the order of the works. */
export function WaitsWindow({ op, onClose }: { op: ServiceOperation; onClose: () => void }) {
  const { t } = useTranslation();
  const company = useCompany();
  const refresh = useOperationRefresh();
  const [comments, setComments] = useState<Partial<Record<WaitKind, string>>>(() =>
    Object.fromEntries(op.waits.map((wait) => [wait.kind, wait.comment])),
  );
  const save = useCommand<Record<string, unknown>, { operation: ServiceOperation }>(
    `/c/${company.public_id}/service/operations/${op.id}/waits`,
  );
  const set = (kind: WaitKind, comment: string | undefined) => setComments({ ...comments, [kind]: comment });
  async function submit(event: FormEvent) {
    event.preventDefault();
    const waits = chosenWaits(comments);
    if (sameWaits(op.waits, waits)) return onClose();
    const result = await save.run({ waits, expected_version: op.version });
    if (!result) return;
    onClose();
    await refresh(result);
  }
  return (
    <Modal centered title={t("service.waits")} onClose={onClose}>
      <form onSubmit={submit}>
        {WAIT_KINDS.map((kind) => {
          const comment = comments[kind];
          const label = t(`service.wait_${kind}`);
          return (
            <div key={kind} className="wait-choice" role="group" aria-label={label}>
              <label className="check">
                <input type="checkbox" checked={comment !== undefined} onChange={(e) => set(kind, e.target.checked ? "" : undefined)} /> {label}
              </label>
              {comment !== undefined ? (
                <Field label={t("service.wait_comment")}>
                  <input value={comment} maxLength={300} onChange={(e) => set(kind, e.target.value)} />
                </Field>
              ) : null}
              {kind === "client" && op.awaiting_client ? <p className="muted small">{t("service.wait_client_known")}</p> : null}
            </div>
          );
        })}
        <div className="actions">
          <button type="submit" disabled={save.pending}>
            {t("common.save")}
          </button>
        </div>
      </form>
      <ErrorMessage error={save.error} />
    </Modal>
  );
}
