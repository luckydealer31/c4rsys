import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { reread } from "./queries";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A list on the screen, read in `ms`. */
async function shown(client: QueryClient, key: string, ms: number) {
  const read = vi.fn(async () => {
    await wait(ms);
    return read.mock.calls.length;
  });
  const stop = new QueryObserver(client, { queryKey: [key], queryFn: read }).subscribe(() => undefined);
  await vi.waitFor(() => expect(client.getQueryData([key])).toBe(1));
  return { read, stop };
}

describe("the wait for what a command has changed", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  afterEach(() => client.clear());

  it("lasts while the lists are read again, one after another too", async () => {
    const lists = [await shown(client, "orders", 20), await shown(client, "clients", 20)];
    const ended = reread(client).then(() => [client.getQueryData(["orders"]), client.getQueryData(["clients"])]);
    for (const key of ["orders", "nothing", "clients"]) await client.invalidateQueries({ queryKey: [key] });
    expect(await ended).toEqual([2, 2]);
    for (const list of lists) list.stop();
  });

  it("ends when a list cannot be read", async () => {
    const list = await shown(client, "orders", 5);
    list.read.mockRejectedValueOnce(new Error("no connection"));
    const ended = reread(client);
    void client.invalidateQueries({ queryKey: ["orders"] });
    await ended;
    expect(client.getQueryState(["orders"])?.status).toBe("error");
    list.stop();
  });

  it("is over at once when nothing is read again, whatever is read for the first time", async () => {
    const first = new QueryObserver(client, { queryKey: ["report"], queryFn: () => wait(5000) }).subscribe(() => undefined);
    const begun = Date.now();
    await reread(client);
    expect(Date.now() - begun).toBeLessThan(500);
    first();
  });
});
