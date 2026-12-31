import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useCommand } from "../../api/useCommand";
import { MotionIcon } from "../../components/motion/MotionIcon";
import { useDismiss } from "../../components/useDismiss";
import { ErrorMessage, Field, Modal } from "../../components/ui";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { apiList, type CardType } from "./cardLists";

/** What is done with a role from the row of its list (customer's decisions of 03.12.2026): a
 * role is not simply taken away — its card goes to the archive or, for a client, to the
 * blacklist with a reason. The card of another role of the same person is not touched. */
export function RowActions({
  cardType,
  card,
  onChanged,
}: {
  cardType: CardType;
  card: { id: string; version: number; state: string; blacklisted?: boolean };
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const company = useCompany();
  const can = useCan();
  const base = `/c/${company.public_id}/${apiList(cardType)}/${card.id}`;
  const archive = useCommand<{ expected_version: number }, unknown>(`${base}/archive`);
  const restore = useCommand<{ expected_version: number }, unknown>(`${base}/restore`);
  const ban = useCommand<{ reason: string }, unknown>(`${base}/restrictions`);
  const [open, setOpen] = useState(false);
  const [banning, setBanning] = useState(false);
  const [reason, setReason] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const toArchive = card.state === "active" && can(`${cardType}.archive`);
  const fromArchive = card.state === "archived" && can(`${cardType}.restore`);
  const toBlacklist = cardType === "client" && card.state === "active" && !card.blacklisted && can("client.blacklist.add");
  if (!toArchive && !fromArchive && !toBlacklist) return null;
  const run = async (command: typeof archive) => {
    setOpen(false);
    if ((await command.run({ expected_version: card.version })) !== null) await onChanged();
  };
  return (
    <div className="row-menu" ref={root} data-testid="row-actions">
      <button
        type="button"
        className="row-menu-button"
        aria-label={t("cards.row_actions")}
        title={t("cards.row_actions")}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen(!open)}
      >
        <MotionIcon name="more" size={16} />
      </button>
      {open ? (
        <div className="popup row-menu-pop" role="menu">
          {toArchive ? (
            <button type="button" role="menuitem" className="menu-row" onClick={() => run(archive)}>
              {t("cards.menu_archive")}
            </button>
          ) : null}
          {fromArchive ? (
            <button type="button" role="menuitem" className="menu-row" onClick={() => run(restore)}>
              {t("cards.restore")}
            </button>
          ) : null}
          {toBlacklist ? (
            <button
              type="button"
              role="menuitem"
              className="menu-row"
              onClick={() => {
                setOpen(false);
                setBanning(true);
              }}
            >
              {t("cards.menu_blacklist")}
            </button>
          ) : null}
        </div>
      ) : null}
      <ErrorMessage error={archive.error ?? restore.error} />
      {banning ? (
        <Modal title={t("cards.blacklist_add")} onClose={() => setBanning(false)}>
          <div className="stack">
            <Field label={t("cards.reason")}>
              <input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <ErrorMessage error={ban.error} />
            <div className="actions">
              <button
                type="button"
                disabled={!reason.trim() || ban.pending}
                onClick={async () => {
                  if ((await ban.run({ reason })) !== null) {
                    setBanning(false);
                    setReason("");
                    await onChanged();
                  }
                }}
              >
                {t("common.save")}
              </button>
              <button type="button" className="secondary" onClick={() => setBanning(false)}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
