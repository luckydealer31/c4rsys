import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Row =
  | { kind: "group"; label: string }
  | { kind: "option"; index: number; label: string; disabled: boolean };

/** What a list offers, in its order: the options, and the names of their groups. */
function rowsOf(list: HTMLSelectElement): Row[] {
  const rows: Row[] = [];
  const option = (o: HTMLOptionElement, off: boolean) => {
    if (!o.hidden) rows.push({ kind: "option", index: o.index, label: o.label || o.text, disabled: o.disabled || off });
  };
  for (const child of Array.from(list.children)) {
    if (child instanceof HTMLOptGroupElement) {
      rows.push({ kind: "group", label: child.label });
      for (const o of Array.from(child.children)) if (o instanceof HTMLOptionElement) option(o, child.disabled);
    } else if (child instanceof HTMLOptionElement) option(child, false);
  }
  return rows;
}

const ours = (target: EventTarget | null): HTMLSelectElement | null => {
  const list = target instanceof Element ? target.closest("select") : null;
  return list && !list.multiple && list.size <= 1 && !list.disabled ? list : null;
};

/** Every list that drops opens as a short list of ours (customer's decision of 31.12.2026: the
 * list of the browser was as high as the screen): a few lines are seen, the rest is scrolled.
 * It is one for the whole application — the lists themselves stay what they are, with their
 * options and what they do on a choice; only what opens is replaced. It is chosen with the
 * pointer or the keys: the arrows, Home and End, letters, Enter, Escape. A phone keeps the list
 * of its system, which is made for a finger. */
export function SelectLists() {
  const [list, setList] = useState<HTMLSelectElement | null>(null);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const pop = useRef<HTMLDivElement>(null);
  // What the listeners of the page see now.
  const now = useRef({ list, active });
  now.current = { list, active };
  const typed = useRef({ text: "", at: 0 });

  useEffect(() => {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const open = (target: HTMLSelectElement) => {
      setPlace({ visibility: "hidden" });
      setActive(target.selectedIndex);
      setList(target);
    };
    const close = () => setList(null);
    const pick = (target: HTMLSelectElement, index: number) => {
      close();
      if (index < 0 || index === target.selectedIndex) return;
      target.selectedIndex = index;
      target.dispatchEvent(new Event("input", { bubbles: true }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const onDown = (event: MouseEvent) => {
      const inside = event.target instanceof Node && pop.current?.contains(event.target);
      if (inside) {
        // The list keeps the focus, and what stands under the list does not hear the press.
        event.preventDefault();
        const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-index]") : null;
        if (row && now.current.list && !row.hasAttribute("disabled")) pick(now.current.list, Number(row.dataset.index));
        event.stopPropagation();
        return;
      }
      const target = event.button === 0 ? ours(event.target) : null;
      if (!target) return close();
      event.preventDefault();
      target.focus();
      if (now.current.list === target) close();
      else open(target);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const opened = now.current.list;
      if (!opened) {
        const target = ours(event.target);
        if (target && [" ", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) {
          event.preventDefault();
          open(target);
        }
        return;
      }
      const options = rowsOf(opened).filter((row) => row.kind === "option" && !row.disabled) as Extract<Row, { kind: "option" }>[];
      const at = options.findIndex((row) => row.index === now.current.active);
      const go = (to: number) => setActive(options[Math.min(Math.max(to, 0), options.length - 1)]?.index ?? -1);
      if (event.key === "Escape" || event.key === "Tab") {
        close();
        if (event.key === "Tab") return;
        event.stopPropagation();
      } else if (event.key === "ArrowDown") go(at + 1);
      else if (event.key === "ArrowUp") go(at - 1);
      else if (event.key === "Home") go(0);
      else if (event.key === "End") go(options.length - 1);
      else if (event.key === "Enter" || event.key === " ") pick(opened, now.current.active);
      else if (event.key.length === 1) {
        // Letters typed one after another find the option that begins with them.
        const fresh = Date.now() - typed.current.at > 700;
        typed.current = { text: (fresh ? "" : typed.current.text) + event.key.toLowerCase(), at: Date.now() };
        const found = options.find((row) => row.label.trim().toLowerCase().startsWith(typed.current.text));
        if (found) setActive(found.index);
      } else return;
      event.preventDefault();
    };
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && pop.current?.contains(event.target))) close();
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  // Under the list, as wide as it at least; above it where there is no room below; never
  // beyond the edge of the screen.
  useLayoutEffect(() => {
    if (!list || !pop.current) return;
    if (!list.isConnected) return setList(null);
    const at = list.getBoundingClientRect();
    const size = pop.current.getBoundingClientRect();
    const edge = 8;
    const width = Math.max(size.width, at.width);
    const left = Math.max(edge, Math.min(at.left, window.innerWidth - width - edge));
    const below = at.bottom + 4;
    const top = below + size.height > window.innerHeight - edge ? Math.max(edge, at.top - size.height - 4) : below;
    setPlace({ left, top, minWidth: at.width, visibility: "visible" });
    pop.current.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [list]);
  useLayoutEffect(() => {
    pop.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!list) return null;
  // A window over the page is the top layer of the browser: its list is drawn inside it.
  return createPortal(
    <div ref={pop} className="popup select-list" role="listbox" aria-label={list.getAttribute("aria-label") ?? undefined} style={place}>
      {rowsOf(list).map((row, n) =>
        row.kind === "group" ? (
          <div key={`g${n}`} className="select-list-group">
            {row.label}
          </div>
        ) : (
          <button
            key={row.index}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={row.index === list.selectedIndex}
            data-index={row.index}
            data-active={row.index === active}
            disabled={row.disabled}
            title={row.label}
            onMouseEnter={() => setActive(row.index)}
          >
            {row.label || "\u00a0"}
          </button>
        ),
      )}
    </div>,
    list.closest("dialog") ?? document.body,
  );
}
