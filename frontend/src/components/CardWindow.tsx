import { useState, type Context, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import type { ApiError } from "../api/client";
import type { JournalEntry } from "../api/types";
import { JournalTable } from "../pages/settings/EmployeesPage";
import { Icon } from "./icons";
import { useCardsInWindow } from "./kept";
import { ErrorMessage, FilterTabs, Loading, Modal } from "./ui";

/** The history of what a window shows, as its page reads it. */
export type CardHistory = { isLoading: boolean; error: unknown; entries: JournalEntry[]; zone: string };

/** The frame of the window of a card — of an order, of an ordered service — as that of a trip and
 * of a rental (customer's decision of 18.12.2026): the number in the title, the state beside it,
 * the history under its sign with the way back, one tab, and the title and the tab standing still
 * while the contents are scrolled. */
export function CardWindow({
  title,
  state,
  tab,
  history,
  tags,
  onClose,
  children,
}: {
  title: string;
  state?: ReactNode;
  /** The tags of the record: in the line of the title, at its right edge (customer's remark of
   * 19.12.2026). */
  tags?: ReactNode;
  tab: string;
  /** Not given where there is no history or the user may not see it. */
  history?: CardHistory | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [wanted, setWanted] = useState(false);
  const historyOpen = wanted && Boolean(history);
  const shown = historyOpen ? "history" : "card";
  return (
    <Modal
      wide
      title={title}
      onClose={onClose}
      beside={
        state || history || tags ? (
          <>
            {state}
            {history ? (
              <button
                type="button"
                className="icon-button head-icon"
                title={historyOpen ? t("rentals.back_to_card") : t("rentals.history")}
                aria-label={historyOpen ? t("rentals.back_to_card") : t("rentals.history")}
                onClick={() => setWanted(!historyOpen)}
              >
                <Icon name={historyOpen ? "undo" : "clock"} size={16} />
              </button>
            ) : null}
            {tags}
          </>
        ) : undefined
      }
    >
      <div className="tabs-bar">
        <FilterTabs items={[[shown, historyOpen ? t("rentals.history") : tab]]} value={shown} onChange={() => undefined} />
      </div>
      {historyOpen && history ? (
        <div className="table-scroll trip-scroll trip-journal">
          {history.isLoading ? <Loading /> : null}
          <ErrorMessage error={history.error as ApiError} />
          <JournalTable entries={history.entries} timeZone={history.zone} />
        </div>
      ) : (
        <div className="trip-scroll card-window">{children}</div>
      )}
    </Modal>
  );
}

/** A link to a card, wherever it stands, opens the window of the card over the page it is pressed
 * on — or leads to the page of the card, where the user has set so in the profile (customer's
 * decision of 18.12.2026). `pattern` finds the card in the path of the link. A link opened in a
 * new tab, and one to a place inside the card, lead to the page. */
export function LinkWindows({
  pattern,
  render,
  children,
  place,
}: {
  /** The window is drawn not here but where this context is read — deeper, inside the other
   * windows' listeners: so the links of the window are heard by them, while this one hears the
   * links of their windows. */
  place?: Context<ReactNode>;
  pattern: RegExp;
  /** `start` — the action the window is opened for: what the pressed link names in `data-start`;
   * `asked` — what stands in the link after «?». */
  render: (id: string, onClose: () => void, start: string | undefined, asked: string) => ReactNode;
  children: ReactNode;
}) {
  const [card, setCard] = useState<string | null>(null);
  const [start, setStart] = useState<string | undefined>(undefined);
  const [asked, setAsked] = useState("");
  const { pathname } = useLocation();
  // A link inside the window leads to another page: the window does not follow.
  const [openedOn, setOpenedOn] = useState(pathname);
  // The page left, the window is gone for good: it does not come back with the page.
  if (card && openedOn !== pathname) setCard(null);
  const shown = card && openedOn === pathname ? card : null;
  const inWindow = useCardsInWindow();
  return (
    <div
      className="trip-windows"
      onClickCapture={(event) => {
        if (!inWindow) return;
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = (event.target as HTMLElement).closest?.("a[href]");
        // A link that names the page itself (`data-page`) leads to the page.
        if (!link || link.getAttribute("target") || link.hasAttribute("data-page")) return;
        const url = new URL((link as HTMLAnchorElement).href);
        const found = pattern.exec(url.pathname);
        if (!found?.[1] || url.hash) return;
        // The link itself does not lead anywhere then; what stands around it still hears the
        // press — a menu the link is a line of closes.
        event.preventDefault();
        setCard(found[1]);
        setStart((link as HTMLElement).dataset.start);
        setAsked(url.search);
        setOpenedOn(pathname);
      }}
    >
      {place ? (
        <place.Provider value={shown ? render(shown, () => setCard(null), start, asked) : null}>{children}</place.Provider>
      ) : (
        <>
          {children}
          {shown ? render(shown, () => setCard(null), start, asked) : null}
        </>
      )}
    </div>
  );
}
