/** The line under the tabs of a section (customer's decision of 23.12.2026): one line of one
 * height on every tab, closed by a rule across the whole page, so the list under it begins at
 * the same place whatever the tab shows. The filters of the open tab stand in it at the left,
 * the buttons that begin a record at the right; a tab with neither leaves the line empty. */
import { createContext, type CSSProperties, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Places = { main: HTMLElement | null; end: HTMLElement | null };

/** `undefined`: the page has no such line, and what is meant for it stays where it is written. */
const PlacesContext = createContext<Places | undefined>(undefined);

/** The words of a choice that do not fit into its button, or `null` when they are seen whole.
 * A list that drops does not tell its own overflow, so its words are measured in its font. */
function cutWords(control: HTMLElement): string | null {
  if (control instanceof HTMLSelectElement) {
    const words = control.selectedOptions[0]?.text.trim() ?? "";
    if (!words) return null;
    const look = getComputedStyle(control);
    const pen = document.createElement("canvas").getContext("2d");
    if (!pen) return null;
    pen.font = `${look.fontStyle} ${look.fontWeight} ${look.fontSize} ${look.fontFamily}`;
    const room = control.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight);
    return pen.measureText(words).width > room + 0.5 ? words : null;
  }
  const words = control.textContent?.trim() ?? "";
  return words && control.scrollWidth > control.clientWidth ? words : null;
}

type Cut = { words: string; at: DOMRect };

/** The whole words of a choice whose button cuts them (customer's remark of 30.12.2026): shown
 * under the button while the pointer is over it. */
function CutTip({ cut }: { cut: Cut }) {
  const pop = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!pop.current) return;
    const size = pop.current.getBoundingClientRect();
    const edge = 8;
    const left = Math.min(Math.max(edge, cut.at.left), window.innerWidth - size.width - edge);
    setPlace({ left, top: cut.at.bottom + 6, visibility: "visible" });
  }, [cut]);
  return (
    <span ref={pop} className="info-pop" style={place} role="tooltip" data-testid="cut-tip">
      {cut.words}
    </span>
  );
}

export function SubBar({ main, end, children }: { main?: ReactNode; end?: ReactNode; children?: ReactNode }) {
  const [mainPlace, setMainPlace] = useState<HTMLElement | null>(null);
  const [endPlace, setEndPlace] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState<Cut | null>(null);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  // The choices of a tab are put into the line from outside it, so the pointer is listened to on
  // the line itself: what React hands on does not pass through here.
  useEffect(() => {
    if (!bar) return;
    const over = (e: MouseEvent) => {
      const control = (e.target as HTMLElement).closest<HTMLElement>("select, button.multi-pick-button");
      const words = control ? cutWords(control) : null;
      setCut(control && words ? { words, at: control.getBoundingClientRect() } : null);
    };
    const away = () => setCut(null);
    bar.addEventListener("mouseover", over);
    bar.addEventListener("mouseleave", away);
    bar.addEventListener("mousedown", away);
    return () => {
      bar.removeEventListener("mouseover", over);
      bar.removeEventListener("mouseleave", away);
      bar.removeEventListener("mousedown", away);
    };
  }, [bar]);
  return (
    <>
      <div className="sub-bar" data-testid="sub-bar" ref={setBar}>
        {cut ? <CutTip cut={cut} /> : null}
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
