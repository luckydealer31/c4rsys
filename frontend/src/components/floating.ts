import { useLayoutEffect, useRef } from "react";

/** A list that drops from its field inside a window: it is laid over the window instead of
 * being cut by its edge or making the window grow (customer's remark of 23.12.2026). The list
 * is at least `minWidth` wide — it may be wider than its field — and is scrolled when long.
 * Outside a window the list stays where the styles put it. */
export function useListOverWindow<T extends HTMLElement>(shown: boolean, minWidth = 320) {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const anchor = list?.parentElement;
    if (!shown || !list || !anchor || !list.closest("dialog")) return;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const width = Math.min(Math.max(box.width, minWidth), window.innerWidth - 16);
      list.classList.add("over-window");
      list.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - width - 8))}px`;
      list.style.top = `${box.bottom}px`;
      list.style.width = `${width}px`;
      list.style.maxHeight = `${Math.max(120, Math.min(280, window.innerHeight - box.bottom - 16))}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [shown, minWidth]);
  return ref;
}
