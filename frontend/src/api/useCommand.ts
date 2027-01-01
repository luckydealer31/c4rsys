import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { api, ApiError, type RequestOptions } from "./client";
import { reread } from "./queries";

/**
 * A business command with its Idempotency-Key (A07). The key lives as long as the same request is
 * being retried: a repeated click or a network retry with the same body reuses it, so the server
 * posts the operation once (acceptance criterion 4, E10). A changed body starts a new key.
 *
 * After a success the command stays `pending`, and its key is kept, until the screen has read again
 * what was changed: till then it shows the old, and one more press would do the same twice or be
 * refused for its old version (customer's request of 28.12.2026).
 *
 * A request that changes nothing ends as a success with an empty answer: who reads the answer
 * of a change reads it as one that may hold nothing.
 */
export function useCommand<TBody, TResult>(
  path: string | ((body: TBody) => string),
  method: RequestOptions["method"] = "POST",
) {
  const client = useQueryClient();
  const key = useRef<{ request: string; key: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const run = useCallback(
    async (body: TBody): Promise<TResult | null> => {
      const target = typeof path === "function" ? path(body) : path;
      const request = `${target} ${JSON.stringify(body)}`;
      if (key.current?.request !== request) key.current = { request, key: crypto.randomUUID() };
      const mine = key.current;
      setPending(true);
      setError(null);
      try {
        const result = await api<TResult>(target, {
          method,
          body,
          idempotencyKey: mine.key,
        });
        void reread(client).then(() => {
          // Another request of the same command has its own end.
          if (key.current !== mine) return;
          key.current = null;
          setPending(false);
        });
        return result;
      } catch (caught) {
        // Saved with nothing changed is saved all the same (customer's decision of 01.01.2027):
        // the server has written nothing and says so, and the screen goes on as after a
        // success — with no error and with nothing in the answer.
        if (caught instanceof ApiError && caught.code === "NOTHING_TO_CHANGE") {
          if (key.current === mine) {
            key.current = null;
            setPending(false);
          }
          return {} as TResult;
        }
        // The key is kept: if the request did reach the server, a retry returns that result.
        setError(caught instanceof ApiError ? caught : new ApiError(0, null));
        if (key.current === mine) setPending(false);
        return null;
      }
    },
    [client, path, method],
  );

  return { run, pending, error, clearError: () => setError(null) };
}
