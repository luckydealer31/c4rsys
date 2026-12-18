import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { api } from "../api/client";
import type { User } from "../api/types";
import { ME_KEY, useMe } from "../auth";

/** What a list is narrowed by, kept for the user (customer's decisions of 08.12.2026): whoever
 * has put it finds it as it was when the list is opened again — after another section, another
 * day or on another device — until it is reset. Kept in the profile, only for the lists the
 * customer has named; `list` names the list. What was kept is laid over `initial`, so a part
 * that is new since then has its initial value. */
export function useKept<T extends object>(list: string, initial: T): [T, (changes: Partial<T>) => void] {
  const me = useMe();
  const client = useQueryClient();
  const [value, setValue] = useState<T>(() => ({ ...initial, ...(me.data?.list_looks?.[list] as Partial<T> | undefined) }));
  // As the last change has left it: several changes may come before the page is drawn again.
  const now = useRef(value);

  // What is typed is not sent letter by letter: the look is sent when it has stood for a
  // moment, the looks one after another. The last one is not lost when the list or the page
  // itself is left: it is sent then, and the request outlives the page.
  const waiting = useRef<T | null>(null);
  const sending = useRef(false);
  const timer = useRef<number | null>(null);
  const send = useRef(async () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    if (sending.current) return;
    sending.current = true;
    try {
      while (waiting.current) {
        const look = waiting.current;
        waiting.current = null;
        // A command of the profile, with its key (A07); a look that did not reach the server
        // is put again by the next change.
        await api("/me", {
          method: "PATCH",
          body: { list_looks: { [list]: look } },
          idempotencyKey: crypto.randomUUID(),
          keepalive: true,
        }).catch(() => null);
      }
    } finally {
      sending.current = false;
    }
  });
  useEffect(() => {
    const flush = () => void send.current();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  function keep(changes: Partial<T>) {
    const next = { ...now.current, ...changes };
    now.current = next;
    setValue(next);
    // The profile in hand knows it at once: the list opened again reads it from there.
    const user = client.getQueryData<User | null>(ME_KEY);
    if (user) client.setQueryData(ME_KEY, { ...user, list_looks: { ...user.list_looks, [list]: next } });
    waiting.current = next;
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void send.current(), 300);
  }

  return [value, keep];
}

/** Under this name the profile keeps how the card of a record is opened. */
export const CARDS_LOOK = "cards";
export type CardsLook = { open: "window" | "page" };

/** Whether a link to a rental, a booking or a trip opens its card in a window over the page it
 * is pressed on, or leads to the page of the card — as the user has set it in the profile
 * (customer's decision of 18.12.2026). */
export function useCardsInWindow(): boolean {
  const me = useMe();
  return (me.data?.list_looks?.[CARDS_LOOK] as Partial<CardsLook> | undefined)?.open !== "page";
}
