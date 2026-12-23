/** The line under the tabs of a section (customer's decision of 23.12.2026): one line of one
 * height on every tab, closed by a rule across the whole page, so the list under it begins at
 * the same place whatever the tab shows. The filters of the open tab stand in it at the left,
 * the buttons that begin a record at the right; a tab with neither leaves the line empty. */
import { createContext, type ReactNode, useContext, useState } from "react";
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

/** A choice of the line under the tabs. The button holds the chosen value alone — «In transit»,
 * «Active»: the name of the choice is not written (customer's decision of 23.12.2026) and is
 * left for the screen reader. */
export function BarPick({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <span className="pick-button bar-pick">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {children}
      </select>
    </span>
  );
}
