import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";

import { Icon } from "./icons";

/** A card that is a page of its own — of a client, a counterparty, an investor, an employee —
 * shown in a window over the list (customer's decision of 31.12.2026, by the setting of the
 * profile «Cards are opened»): the page reads which card it is and which of its tabs is open
 * from the address; in a window the address stays that of the list, so the frame holds both. */
type Frame = {
  id: string;
  params: URLSearchParams;
  setParams: (next: Record<string, string>) => void;
  /** Another card instead of this one: the path of its page, with what stands after «?». */
  open: (path: string) => void;
  close: () => void;
  /** The path of the page of the card: the sign beside its name leads there. */
  page?: string;
};
const Context = createContext<Frame | null>(null);

/** The frame of the window the card is shown in; `null` on the page of the card. */
export const useCardFrame = () => useContext(Context);

/** Which card it is: of the window, or of the address of the page. */
export function useCardId(): string {
  const frame = useContext(Context);
  const { id = "" } = useParams();
  return frame ? frame.id : id;
}

/** What stands after «?» for the card — its tab and the part of the tab — and how it is set. */
export function useCardParams(): [URLSearchParams, (next: Record<string, string>, how?: { replace?: boolean }) => void] {
  const frame = useContext(Context);
  const [params, setParams] = useSearchParams();
  return frame ? [frame.params, frame.setParams] : [params, setParams];
}

export function CardFrame({
  id,
  asked,
  open,
  close,
  page,
  children,
}: {
  page?: string;
  id: string;
  /** What stood in the pressed link after «?». */
  asked: string;
  open: (path: string) => void;
  close: () => void;
  children: ReactNode;
}) {
  const [params, setParams] = useState(() => new URLSearchParams(asked));
  const frame = useMemo<Frame>(
    () => ({ id, params, setParams: (next) => setParams(new URLSearchParams(next)), open, close, page }),
    [id, params, open, close, page],
  );
  return <Context.Provider value={frame}>{children}</Context.Provider>;
}

/** In a window the name of the card is its title, and the sign right after the name leads to the
 * page of the card (customer's remark of 02.01.2027). On the page itself there is no sign.
 * `data-page`: this link is not heard by the windows — it leads to the page. */
export function OpenPageLink() {
  const frame = useContext(Context);
  const { t } = useTranslation();
  if (!frame?.page) return null;
  // The page opens at the tab the window shows now.
  const asked = frame.params.toString();
  const where = asked ? `${frame.page}?${asked}` : frame.page;
  return (
    <Link className="icon-button head-icon open-page" data-page="" to={where} title={t("cards.open_page")} aria-label={t("cards.open_page")}>
      <Icon name="open_page" size={16} />
    </Link>
  );
}
