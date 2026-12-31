import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router";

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
  children,
}: {
  id: string;
  /** What stood in the pressed link after «?». */
  asked: string;
  open: (path: string) => void;
  close: () => void;
  children: ReactNode;
}) {
  const [params, setParams] = useState(() => new URLSearchParams(asked));
  const frame = useMemo<Frame>(
    () => ({ id, params, setParams: (next) => setParams(new URLSearchParams(next)), open, close }),
    [id, params, open, close],
  );
  return <Context.Provider value={frame}>{children}</Context.Provider>;
}
