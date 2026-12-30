import { useCallback, useRef, useState } from "react";

import { useDismiss } from "./useDismiss";

/** A choice of one from a long list (customer's remark of 31.12.2026: the list of the browser
 * was as high as the screen and went beyond it). The button has the look of every choice; its
 * list is short — a few lines are seen, the rest is scrolled. `value` empty — all. */
export function ListPick({
  options,
  value,
  onChange,
  label,
  all,
}: {
  options: { id: string; name: string }[];
  value: string;
  onChange: (value: string) => void;
  /** What is chosen here, for the reader of the screen. */
  label: string;
  /** The text of «all». */
  all: string;
}) {
  const [open, setOpen] = useState(false);
  // The list opens under the button; above it where there is no room below.
  const [up, setUp] = useState(false);
  const toggle = () => {
    const box = root.current?.getBoundingClientRect();
    if (!open && box) setUp(box.bottom + 250 > window.innerHeight && box.top > 250);
    setOpen(!open);
  };
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const pick = (id: string) => {
    onChange(id);
    close();
  };
  return (
    <div className="multi-pick list-pick" ref={root}>
      <button type="button" className="multi-pick-button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={toggle}>
        {options.find((o) => o.id === value)?.name ?? all}
      </button>
      {open ? (
        <div className={`popup multi-pick-pop list-pick-pop${up ? " to-top" : ""}`} role="listbox" aria-label={label}>
          {[{ id: "", name: all }, ...options].map((o) => (
            <button key={o.id} type="button" role="option" aria-selected={o.id === value} title={o.name} onClick={() => pick(o.id)}>
              {o.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
