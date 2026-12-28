import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";

import { api } from "./client";

/** A read of the API. Keys start with the company so a switch never mixes data (§ 3.3.8).
 * `keep` leaves the previous answer on the screen while another period of the same list loads. */
export function useApi<T>(key: readonly unknown[], path: string, enabled = true, keep = false) {
  // A refusal (no right, not found) is final: retrying it only delays showing the message.
  return useQuery({ queryKey: key, queryFn: () => api<T>(path), enabled, retry: false, placeholderData: keep ? keepPreviousData : undefined });
}

/** Resolves when everything on the screen that is being read again has been read. The first look is
 * taken after the caller has gone on, for it is the caller who begins that reading. */
export function reread(client: QueryClient): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // What is read for the first time shows nothing old; without connection nothing is read.
        if (client.isFetching({ type: "active", predicate: (query) => query.state.data !== undefined })) return;
        forget();
        resolve();
      });
    };
    const forget = client.getQueryCache().subscribe(look);
    look();
  });
}
