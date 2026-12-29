import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";

import { MotionIcon } from "../components/motion/MotionIcon";
import { useTabOrder } from "./tabOrder";

// The mode of putting the tabs in order is one for the whole page (customer's decision of
// 24.11.2026): one button switches it on for the tabs and for the tabs under them at once.
let orderingNow = false;
const watchers = new Set<() => void>();
function setOrderingNow(next: boolean) {
  if (orderingNow === next) return;
  orderingNow = next;
  watchers.forEach((tell) => tell());
}
function watch(tell: () => void) {
  watchers.add(tell);
  return () => {
    watchers.delete(tell);
  };
}

/** The order of one row of tabs: the row as the user has put it, and what moves a tab in the
 * mode of the order — the pointer that drags it, or the arrows. One for the tabs of a section
 * and for the tabs under them. */
function useOrdering<T extends string>(section: string, keys: T[]) {
  const order = useTabOrder(section, keys);
  const list = useRef<HTMLDivElement>(null);
  const ordering = useSyncExternalStore(watch, () => orderingNow);
  // While a tab is dragged: the tab and the order as it is shown under the pointer.
  const [dragged, setDragged] = useState<T | null>(null);
  const [draft, setDraft] = useState<T[] | null>(null);
  const shown = draft ?? order.ordered;
  // The same, as the events of the pointer read it: they may come faster than the page is
  // drawn again, and must not act on what was before.
  const drag = useRef<{ key: T; order: T[] } | null>(null);

  // «Escape» leaves the mode.
  useEffect(() => {
    if (!ordering) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOrderingNow(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ordering]);

  /** With `key` put at the place the pointer shows: after the tabs that stand before the
   * pointer — in the lines above it, or in its line with the middle to the left of it. */
  function placed(key: T, from: T[], x: number, y: number): T[] {
    const others = from.filter((other) => other !== key);
    let before = 0;
    for (const other of others) {
      const box = list.current?.querySelector(`[data-tab="${other}"]`)?.getBoundingClientRect();
      if (box && (box.bottom < y || (box.top <= y && box.left + box.width / 2 < x))) before += 1;
    }
    return [...others.slice(0, before), key, ...others.slice(before)];
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!ordering) return;
    const key = (event.target as Element).closest<HTMLElement>("[data-tab]")?.dataset.tab as T | undefined;
    if (!key) return;
    event.preventDefault();
    // The list keeps the pointer: the tabs move under it. A pointer that is not a real one —
    // of a test — cannot be kept, and is followed without it.
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* followed without the capture */
    }
    drag.current = { key, order: shown };
    setDragged(key);
    setDraft(shown);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const now = drag.current;
    if (!now) return;
    const next = placed(now.key, now.order, event.clientX, event.clientY);
    if (next.join() === now.order.join()) return;
    drag.current = { key: now.key, order: next };
    setDraft(next);
  }

  function drop() {
    const now = drag.current;
    if (!now) return;
    drag.current = null;
    order.save(now.order);
    setDragged(null);
    setDraft(null);
  }

  /** Without a pointer: the arrows move the tab that has the focus. */
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, key: T) {
    if (!ordering || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    const from = shown.indexOf(key);
    const to = from + (event.key === "ArrowLeft" ? -1 : 1);
    if (to < 0 || to >= shown.length) return;
    const next = shown.filter((other) => other !== key);
    next.splice(to, 0, key);
    order.save(next);
  }

  return {
    ordering,
    shown,
    dragged,
    onKeyDown,
    row: {
      ref: list,
      onPointerDown,
      onPointerMove,
      onPointerUp: drop,
      onPointerCancel: drop,
      onLostPointerCapture: drop,
    },
  };
}

/** The tabs of a section, one look everywhere, in the order the user has put (customer's
 * decisions of 17.11.2026). The order is changed in its own mode, switched on by the button at
 * the right end of the tabs: the tabs sway, and a tab is dragged to its place — by the mouse or
 * by a finger; the others make room at once. In that mode a tab is not opened by a press.
 * `section` — the name the order is kept under. */
export function SectionTabs<T extends string>({
  section,
  tabs,
  current,
  onSelect,
  label,
  centered = false,
  style,
  sub = false,
  second = false,
  after,
  end,
}: {
  section: string;
  tabs: { key: T; text: string }[];
  current: T;
  onSelect: (key: T) => void;
  label?: string;
  centered?: boolean;
  style?: CSSProperties;
  /** The tabs under other tabs: they are put in order by the button of those, and have none
   * of their own. */
  sub?: boolean;
  /** The tabs stand in the line under the tabs of the section: that line has one height on
   * every page (customer's decision of 23.12.2026). */
  second?: boolean;
  /** Stands in the line of the tabs, right after them. */
  after?: ReactNode;
  /** Stands at the right end of the tabs, before the button of their order. */
  end?: ReactNode;
}) {
  const { t } = useTranslation();
  const { ordering, shown, dragged, onKeyDown, row } = useOrdering(
    section,
    tabs.map((tab) => tab.key),
  );
  // The mode does not outlive the page it was switched on at.
  useEffect(() => (sub ? undefined : () => setOrderingNow(false)), [sub]);
  // The button has been pressed here: from then on its drawing plays when it changes.
  const [pressed, setPressed] = useState(false);
  if (tabs.length < 2) return null;
  const text = new Map(tabs.map((tab) => [tab.key, tab.text]));
  const action = t(ordering ? "common.tabs_order_done" : "common.tabs_order");
  return (
    <div className={`tabs-bar${centered ? " centered" : ""}${second ? " second" : ""}`} style={style}>
      <div {...row} className={`tabs left${ordering ? " ordering" : ""}`} role="tablist" aria-label={label}>
        {shown.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            data-tab={key}
            aria-selected={current === key}
            className={[current === key ? "active" : "", dragged === key ? "dragging" : ""].filter(Boolean).join(" ")}
            onClick={() => (ordering ? undefined : onSelect(key))}
            onKeyDown={(event) => onKeyDown(event, key)}
          >
            {text.get(key)}
          </button>
        ))}
      </div>
      {/* The button of the order stands right after the last tab — it is of the tabs
          (customer's remark of 03.12.2026); what the page puts at the right end stays there. */}
      {sub ? null : (
      <button
        type="button"
        className={`icon-button tabs-order${ordering ? " primary" : ""}`}
        aria-pressed={ordering}
        aria-label={action}
        title={action}
        onClick={() => {
          setPressed(true);
          setOrderingNow(!ordering);
        }}
      >
        {/* The animated drawings the customer chose: the sliders (decision of 07.12.2026, instead
            of the two arrows, which now order the columns of the lists), and the check mark
            while the order is being changed. */}
        <MotionIcon key={ordering ? "check" : "sliders"} name={ordering ? "check" : "sliders"} size={18} autoplay={pressed} />
      </button>
      )}
      {after ? <div className="tabs-after">{after}</div> : null}
      {end ? <div className="tabs-end">{end}</div> : null}
    </div>
  );
}

/** The tabs under the tabs of a section that choose what the page shows — «Clients» and
 * «Suppliers» of the settlements, the dashboards. They are put in order as the tabs above them
 * and by the same button (customer's remark of 28.12.2026): they have no button of their own.
 * `section` — the name their order is kept under. An item may carry a mark — «archived»: such a
 * tab is grey, and the mark is said to a screen reader and shown under the pointer. */
export function SubTabs<K extends string>({
  section,
  label,
  items,
  value,
  onChange,
}: {
  section: string;
  label?: string;
  items: [key: K, text: string, mark?: string][];
  value: K;
  onChange: (key: K) => void;
}) {
  const { ordering, shown, dragged, onKeyDown, row } = useOrdering(
    section,
    items.map(([key]) => key),
  );
  const named = new Map(items.map(([key, text, mark]) => [key, { text, mark }]));
  return (
    <div {...row} className={`tabs left${ordering ? " ordering" : ""}`} role="group" aria-label={label}>
      {shown.map((key) => {
        const { text, mark } = named.get(key) ?? {};
        const looks = [value === key ? "active" : "", mark ? "marked" : "", dragged === key ? "dragging" : ""];
        return (
          <button
            key={key}
            type="button"
            data-tab={key}
            aria-pressed={value === key}
            title={mark}
            className={looks.filter(Boolean).join(" ") || undefined}
            onClick={() => (ordering ? undefined : onChange(key))}
            onKeyDown={(event) => onKeyDown(event, key)}
          >
            {text}
            {mark ? <span className="sr-only"> — {mark}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
