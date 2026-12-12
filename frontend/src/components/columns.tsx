import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Icon } from "./icons";
import { useKept } from "./kept";
import { useDismiss } from "./useDismiss";

/** The columns of a list as its user wants them (customer's decisions of 12.12.2026): which of
 * them are shown, in what order they stand and how wide they are — personal, kept in the
 * profile, so they are the same on every device. The list names its columns itself: `data-col`
 * on a heading is the name of the column, `data-lock` keeps it from being hidden, `data-fixed`
 * keeps it where it stands, `data-rigid` keeps its width — the attribute says how wide it is,
 * in px; a heading without a name is left as it is.
 *
 * The list itself is not written anew for that: after each drawing the cells of every row are
 * put in the order of the headings, and the cells of a hidden or a widened column are marked.
 * No style sheet is made on the fly — the server lets in only the styles of the site itself
 * (CSP `style-src 'self'`), so a sheet written here would be thrown away by the browser, as it
 * was on the test server on 12.12.2026. A class and a property of the cell are let in. */
type Kept = { hidden: string[]; shown: string[]; widths: Record<string, number>; order: string[] };
/** `locked` — always shown (`data-lock`); `fixed` — keeps its place (`data-fixed`); `rigid` — as
 * wide as the list says, in px, not dragged (`data-rigid`: a dot, a picture), `null` for a
 * column whose width its user sets; `off` — a column the list has for whoever wants it, not
 * shown until its user puts it on (`data-off`). */
type Column = { col: string; label: string; place: number; locked: boolean; fixed: boolean; rigid: number | null; off: boolean };

const NONE: Kept = { hidden: [], shown: [], widths: {}, order: [] };

function isHidden(column: Column, kept: Kept): boolean {
  if (column.locked) return false;
  return column.off ? !(kept.shown ?? []).includes(column.col) : (kept.hidden ?? []).includes(column.col);
}
const NARROWEST = 48;
const EDGE = 8;
/** A phone draws a list its own way: the widths of a wide screen are not laid on it. */
const NARROW = "(max-width: 760px)";

/** How wide every shown column is drawn, in px. The widths its user has set are shares of the
 * room the table has, not pixels (customer's remark of 12.12.2026: a column put on after the
 * widths were set went out of the screen): the columns whose width may change divide among
 * themselves what the columns of a set width leave, in the proportion of the widths kept — so
 * the table is as wide as what holds it, whatever is put on or off and however wide the window
 * is. A column with no width kept among columns that have one takes their mean. While nothing
 * is kept, only the columns of a set width are sized and the list lays out the rest itself. */
function widthsOf(table: HTMLTableElement, columns: Column[], kept: Kept): Record<string, number> {
  const widths: Record<string, number> = {};
  if (window.matchMedia(NARROW).matches) return widths;
  const shown = columns.filter((column) => !isHidden(column, kept));
  for (const column of shown) if (column.rigid) widths[column.col] = column.rigid;
  const set = kept.widths ?? {};
  const free = shown.filter((column) => column.rigid === null);
  const sized = free.filter((column) => set[column.col]);
  const head = table.tHead?.rows[0];
  const box = table.parentElement;
  if (!sized.length || !head || !box) return widths;
  const style = getComputedStyle(box);
  let room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  for (const column of shown) room -= column.rigid ?? 0;
  // A heading without a name is as wide as the list draws it.
  for (const th of head.children) if (!(th as HTMLElement).dataset.col) room -= th.getBoundingClientRect().width;
  if (room <= 0) return widths;
  const mean = sized.reduce((sum, column) => sum + (set[column.col] ?? 0), 0) / sized.length;
  const share = (column: Column) => set[column.col] || mean;
  const total = free.reduce((sum, column) => sum + share(column), 0);
  // Rounded down, so the columns together are never wider than their room.
  for (const column of free) widths[column.col] = Math.floor((share(column) * room * 100) / total) / 100;
  return widths;
}

/** Marks the cells of every row: `cols-off` — of a hidden column; `cols-sized` with the width
 * in `--cols-w` — of a column its user has made wider or narrower. */
function mark(table: HTMLTableElement, columns: Column[], kept: Kept) {
  const widths = widthsOf(table, columns, kept);
  const count = table.tHead?.rows[0]?.children.length ?? 0;
  const rows = table.querySelectorAll<HTMLElement>(":scope > thead > tr, :scope > colgroup, :scope > tbody > tr, :scope > tfoot > tr");
  for (const row of rows) {
    if (row.children.length !== count) continue;
    for (const column of columns) {
      const cell = row.children[column.place - 1] as HTMLElement | undefined;
      if (!cell) continue;
      const hidden = isHidden(column, kept);
      const width = hidden ? undefined : widths[column.col];
      if (cell.classList.contains("cols-off") !== hidden) cell.classList.toggle("cols-off", hidden);
      if (cell.classList.contains("cols-sized") !== Boolean(width)) cell.classList.toggle("cols-sized", Boolean(width));
      const value = width ? `${width}px` : "";
      if (cell.style.getPropertyValue("--cols-w") !== value) {
        if (value) cell.style.setProperty("--cols-w", value);
        else cell.style.removeProperty("--cols-w");
      }
    }
  }
}

/** Where a cell stood in its row as the list has drawn it: the cells are moved afterwards, and a
 * cell the list adds later stands before the one it was drawn before. */
const homes = new WeakMap<Element, number>();

function asDrawn(row: Element): Element[] {
  const cells = [...row.children];
  if (!cells.some((cell) => homes.has(cell))) cells.forEach((cell, index) => homes.set(cell, index));
  const home = (cell: Element) => homes.get(cell) ?? 0;
  [...cells].reverse().forEach((cell) => {
    if (homes.has(cell)) return;
    const known = cells.filter((one) => homes.has(one)).map(home);
    const next = cell.nextElementSibling;
    if (!next) {
      homes.set(cell, Math.max(...known) + 1);
      return;
    }
    const after = home(next);
    const before = Math.max(after - 1, ...known.filter((one) => one < after));
    homes.set(cell, (before + after) / 2);
  });
  return cells.sort((one, other) => home(one) - home(other));
}

/** Puts the cells of every row in the order of the user: the named columns that are not fixed
 * change places among themselves, every other one keeps its place. */
function arrange(table: HTMLTableElement, order: string[]) {
  const head = table.tHead?.rows[0];
  if (!head) return;
  const heads = asDrawn(head) as HTMLElement[];
  const names = heads.map((th) => (th.dataset.col && th.dataset.fixed === undefined ? th.dataset.col : null));
  const moved = names.filter((name): name is string => name !== null);
  // A column the kept order does not know — the list has got it since, or it could not be moved
  // then — stands after the column it is drawn after, not at the end of the row.
  const wanted = order.filter((name) => moved.includes(name));
  moved.forEach((name, index) => {
    if (wanted.includes(name)) return;
    const before = moved.slice(0, index).reverse().find((one) => wanted.includes(one));
    wanted.splice(before ? wanted.indexOf(before) + 1 : 0, 0, name);
  });
  const left = [...wanted];
  const from = names.map((name, index) => (name === null ? index : names.indexOf(left.shift() ?? name)));
  const rows: Element[] = [head, ...table.querySelectorAll(":scope > colgroup, :scope > tbody > tr, :scope > tfoot > tr")];
  for (const row of rows) {
    if (row.children.length !== heads.length) continue;
    const drawn = asDrawn(row);
    const placed = from.flatMap((index) => drawn[index] ?? []);
    if (placed.some((cell, index) => row.children[index] !== cell)) row.append(...placed);
  }
}

export function useColumns(list: string): { ref: (table: HTMLTableElement | null) => void; button: ReactNode } {
  const name = `cols:${list}`;
  const [kept, keep] = useKept<Kept>(name, NONE);
  const [table, setTable] = useState<HTMLTableElement | null>(null);
  const [columns, setColumns] = useState<Column[]>([]);
  const now = useRef({ kept, columns });
  now.current = { kept, columns };

  // The headings are read and the cells are put in their order after every drawing — of the
  // page and of a part of the list alone: a list may get or lose a column or a row by itself.
  const settle = useRef(() => {});
  settle.current = () => {
    if (!table) return;
    table.dataset.cols = list;
    const last = now.current;
    arrange(table, last.kept.order ?? []);
    const heads = [...table.querySelectorAll<HTMLTableCellElement>(":scope > thead > tr > th")];
    const found = heads
      .filter((th) => th.dataset.col)
      .map((th) => ({
        col: th.dataset.col ?? "",
        label: th.dataset.label ?? th.textContent?.trim() ?? "",
        place: th.cellIndex + 1,
        locked: th.dataset.lock !== undefined,
        fixed: th.dataset.fixed !== undefined,
        rigid: th.dataset.rigid === undefined ? null : Number(th.dataset.rigid) || 0,
        off: th.dataset.off !== undefined,
      }));
    // Set only when the headings have changed, so the drawing does not go round.
    if (JSON.stringify(found) !== JSON.stringify(last.columns)) setColumns(found);
    mark(table, found, last.kept);
    // A line with no column to its left whose width may change is not a line to drag: it is
    // not drawn and shows no pointer of a width.
    let live = false;
    for (const th of heads) {
      if (!th.dataset.col || th.classList.contains("cols-off")) continue;
      th.classList.toggle("cols-dead-before", !live);
      if (th.dataset.rigid === undefined) live = true;
      th.classList.toggle("cols-dead-after", !live);
    }
  };
  useLayoutEffect(() => settle.current());
  useEffect(() => {
    if (!table) return;
    const watcher = new MutationObserver(() => settle.current());
    // The classes too: the list may write the class of a cell anew and take the mark off.
    watcher.observe(table, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    // The widths are shares of the room: they are counted anew when the room changes.
    const sizes = new ResizeObserver(() => settle.current());
    if (table.parentElement) sizes.observe(table.parentElement);
    return () => {
      watcher.disconnect();
      sizes.disconnect();
    };
  }, [table]);


  // The width: the line between two headings is dragged, taken from either side of it; pressed
  // twice, it gives the width back.
  useEffect(() => {
    if (!table) return;
    const head = table.tHead;
    if (!head) return;
    const edgeOf = (event: MouseEvent) => {
      const target = event.target as Element;
      const th = target.closest<HTMLTableCellElement>("th[data-col]");
      // What a heading opens hangs out of it: only the edge of the heading itself is the edge.
      if (!th || !head.contains(th) || target.closest(".popup, .cols-menu")) return null;
      const box = th.getBoundingClientRect();
      if (event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) return null;
      if (event.clientX >= box.right - EDGE) return th;
      if (event.clientX > box.left + EDGE) return null;
      // The left side of the line: it is the edge of the heading shown before this one.
      let before = th.previousElementSibling as HTMLTableCellElement | null;
      while (before && before.getBoundingClientRect().width === 0) before = before.previousElementSibling as HTMLTableCellElement | null;
      return before?.dataset.col ? before : null;
    };
    const shownHeads = () =>
      [...head.querySelectorAll<HTMLTableCellElement>(":scope > tr > th[data-col]")].filter((one) => one.getBoundingClientRect().width > 0);
    // The two columns a line changes: the nearest on each side whose width may change. A column
    // of a set width (`data-rigid`) between them is carried along as it is.
    const sidesOf = (shown: HTMLTableCellElement[], edge: HTMLTableCellElement) => {
      const free = (one: HTMLTableCellElement) => one.dataset.rigid === undefined;
      const at = shown.indexOf(edge);
      return [shown.slice(0, at + 1).reverse().find(free) ?? null, shown.slice(at + 1).find(free) ?? null] as const;
    };
    const down = (event: PointerEvent) => {
      const edge = event.button === 0 ? edgeOf(event) : null;
      if (!edge) return;
      const shown = shownHeads();
      const [th, after] = sidesOf(shown, edge);
      if (!th) return;
      event.preventDefault();
      const col = th.dataset.col ?? "";
      const from = event.clientX;
      // Only the two columns at the line change, as in a spreadsheet (customer's remark of
      // 12.12.2026): what one gains, the next one gives. For that every column shown is held
      // at the width it has now — else the table, as wide as the page, would share the change
      // among all of them.
      const held = Object.fromEntries(
        shown
          .filter((one) => one.dataset.rigid === undefined)
          .map((one) => [one.dataset.col ?? "", Math.round(one.getBoundingClientRect().width)]),
      );
      const start = held[col] ?? 0;
      const next = after?.dataset.col;
      const room = next ? (held[next] ?? 0) - NARROWEST : Infinity;
      let widths = held;
      let width = start;
      const move = (moved: PointerEvent) => {
        const change = Math.min(room, Math.max(NARROWEST - start, Math.round(moved.clientX - from)));
        width = start + change;
        widths = { ...held, [col]: width, ...(next ? { [next]: (held[next] ?? 0) - change } : {}) };
        const { kept: last, columns: all } = now.current;
        mark(table, all, { ...last, widths: { ...last.widths, ...widths } });
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        document.body.classList.remove("cols-dragging");
        if (width !== start) keep({ widths: { ...now.current.kept.widths, ...widths } });
        // The press that ends the dragging is not a press on the heading: it orders nothing.
        const swallow = (click: MouseEvent) => click.stopPropagation();
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      };
      document.body.classList.add("cols-dragging");
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    const twice = (event: MouseEvent) => {
      const edge = edgeOf(event);
      const th = edge ? sidesOf(shownHeads(), edge)[0] : null;
      if (!th) return;
      event.preventDefault();
      event.stopPropagation();
      const col = th.dataset.col ?? "";
      keep({ widths: Object.fromEntries(Object.entries(now.current.kept.widths).filter(([key]) => key !== col)) });
    };
    head.addEventListener("pointerdown", down);
    head.addEventListener("dblclick", twice, true);
    return () => {
      head.removeEventListener("pointerdown", down);
      head.removeEventListener("dblclick", twice, true);
    };
    // `keep` is the same work at every drawing; the table is what the listeners hang on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, list]);

  const ref = useCallback((node: HTMLTableElement | null) => setTable(node), []);
  const toggle = (column: Column, on: boolean) => {
    const key = column.off ? "shown" : "hidden";
    const listed = (kept[key] ?? []).filter((one) => one !== column.col);
    // A column that is off by itself is kept among the shown ones, any other — among the hidden.
    keep({ [key]: on === column.off ? [...listed, column.col] : listed });
  };
  const changed =
    (kept.hidden ?? []).length > 0 ||
    (kept.shown ?? []).length > 0 ||
    Object.keys(kept.widths ?? {}).length > 0 ||
    (kept.order ?? []).length > 0;
  return {
    ref,
    // The list puts the button beside its search (customer's decision of 12.12.2026: not at
    // the table itself).
    button: (
      <ColumnsButton
        columns={columns.filter((column) => !column.fixed)}
        isShown={(column) => !isHidden(column, kept)}
        changed={changed}
        onToggle={toggle}
        onOrder={(order) => keep({ order })}
        onReset={() => keep({ hidden: [], shown: [], widths: {}, order: [] })}
      />
    ),
  };
}

function ColumnsButton({
  columns,
  isShown,
  changed,
  onToggle,
  onOrder,
  onReset,
}: {
  /** The columns its user may move, as they stand now; the locked ones among them are always
   * shown. */
  columns: Column[];
  isShown: (column: Column) => boolean;
  changed: boolean;
  onToggle: (column: Column, on: boolean) => void;
  onOrder: (order: string[]) => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState({ top: 0, right: 0 });
  const root = useRef<HTMLSpanElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const shown = columns.filter(isShown);
  const names = columns.map((column) => column.col);
  const move = (col: string, to: number) => {
    const from = names.indexOf(col);
    if (to < 0 || to >= names.length || to === from) return;
    const next = names.filter((name) => name !== col);
    next.splice(to, 0, col);
    onOrder(next);
  };
  // The line under the pointer takes the dragged column: its place among the lines. The
  // pointer is followed over the whole page, for the lines change places under it.
  const latest = useRef(move);
  latest.current = move;
  const grab = (col: string) => {
    const follow = (event: PointerEvent) => {
      const lines = [...(items.current?.children ?? [])];
      const over = lines.findIndex((line) => event.clientY < line.getBoundingClientRect().bottom);
      latest.current(col, over < 0 ? lines.length - 1 : over);
    };
    const drop = () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", drop);
      document.body.classList.remove("cols-moving");
    };
    document.body.classList.add("cols-moving");
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", drop);
  };
  // The bars moved by the keyboard keep the keyboard after their line has changed its place.
  const held = useRef<string | null>(null);
  useEffect(() => {
    if (!held.current) return;
    items.current?.querySelector<HTMLElement>(`[data-grip="${held.current}"]`)?.focus();
    held.current = null;
  });
  if (!columns.length) return null;
  return (
    <span className="cols-menu" ref={root}>
      <button
        type="button"
        className={`cols-button${changed ? " active" : ""}`}
        aria-label={t("columns.title")}
        aria-haspopup="true"
        aria-expanded={open}
        title={t("columns.title")}
        onClick={(event) => {
          // The list hangs from the button over everything: a window that scrolls its list
          // does not cut it.
          const box = event.currentTarget.getBoundingClientRect();
          setAt({ top: box.bottom + 6, right: Math.max(8, window.innerWidth - box.right) });
          setOpen(!open);
        }}
      >
<Icon name="settings" size={18} />
      </button>
      {open ? (
        <div className="popup head-pop cols-pop" role="group" aria-label={t("columns.title")} style={at}>
          {/* «All» first, as in every choice of a column: it shows every column again and gives
              the widths and the order back. */}
          <button type="button" className="menu-row show-all" aria-pressed={!changed} onClick={onReset}>
            <span className="mark" aria-hidden="true">
              ✓
            </span>
            {t("vehicles.filter_reset")}
          </button>
          <div ref={items}>
            {columns.map((column, index) => (
              <div key={column.col} className="cols-item">
                <label className="menu-check">
                  <input
                    type="checkbox"
                    checked={isShown(column)}
                    // A column the list cannot do without is only moved; the last column shown
                    // stays: a list of the numbers alone says nothing.
                    disabled={column.locked || (shown.length === 1 && shown[0]?.col === column.col)}
                    onChange={(event) => onToggle(column, event.target.checked)}
                  />
                  <span>{column.label || "—"}</span>
                </label>
                {/* The three bars: dragged, they carry the column to its place; the arrows of
                    the keyboard do the same. */}
                <button
                  type="button"
                  className="cols-grip"
                  aria-label={t("columns.move", { column: column.label })}
                  title={t("columns.move", { column: column.label })}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    held.current = column.col;
                    move(column.col, index + (event.key === "ArrowUp" ? -1 : 1));
                  }}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    grab(column.col);
                  }}
                  data-grip={column.col}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M5 7h14M5 12h14M5 17h14" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </span>
  );
}
