/** The line under the tabs of a section (customer's decision of 23.12.2026): one line of one
 * height on every tab, closed by a rule across the whole page, so the list under it begins at
 * the same place whatever the tab shows. The filters of the open tab stand in it at the left,
 * the buttons that begin a record at the right; a tab with neither leaves the line empty. */
import { createContext, type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Places = { main: HTMLElement | null; end: HTMLElement | null };

/** `undefined`: the page has no such line, and what is meant for it stays where it is written. */
const PlacesContext = createContext<Places | undefined>(undefined);

export function SubBar({ main, end, children }: { main?: ReactNode; end?: ReactNode; children?: ReactNode }) {
  const [mainPlace, setMainPlace] = useState<HTMLElement | null>(null);
  const [endPlace, setEndPlace] = useState<HTMLElement | null>(null);
  return (
    <>
      <div className="sub-bar" data-testid="sub-bar">
        <div className="sub-bar-main" ref={setMainPlace}>
          {main}
        </div>
        {end}
        <div className="sub-bar-end" ref={setEndPlace} />
      </div>
      <PlacesContext.Provider value={{ main: mainPlace, end: endPlace }}>{children}</PlacesContext.Provider>
    </>
  );
}

/** What a tab puts into the line of its section: its filters, or — `end` — its buttons. */
export function InSubBar({ end = false, children }: { end?: boolean; children: ReactNode }) {
  const places = useContext(PlacesContext);
  if (places === undefined) return <>{children}</>;
  const place = end ? places.end : places.main;
  return place ? createPortal(children, place) : null;
}

/** A choice of the line under the tabs. The button holds the chosen value alone while it says
 * for itself that nothing is narrowed — «All»; a particular value has the name of the choice
 * before it: «Show: In transit» (customer's decision of 23.12.2026). */
export function BarPick({
  label,
  captioned,
  value,
  onChange,
  children,
}: {
  label: string;
  /** A particular value is chosen: the name of the choice is written before it. */
  captioned: boolean;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const caption = useRef<HTMLSpanElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  // The value begins where the name ends: the name lies over the button, which stays one
  // button — a press on the name opens the list.
  useLayoutEffect(() => {
    const place = () => {
      if (select.current) select.current.style.paddingLeft = caption.current ? `${12 + caption.current.offsetWidth + 6}px` : "";
    };
    place();
    void document.fonts?.ready.then(place);
  }, [captioned, label]);
  return (
    <span className="pick-button bar-pick">
      {captioned ? (
        <span className="pick-caption" ref={caption} aria-hidden="true">
          {label}:
        </span>
      ) : null}
      <select ref={select} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {children}
      </select>
    </span>
  );
}
