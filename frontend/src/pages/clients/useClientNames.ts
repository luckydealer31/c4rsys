import { useApi } from "../../api/queries";
import type { Client } from "../../api/types";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { clientName } from "./ClientsPage";

/** The names of the clients of the company by their ids, for the lists; empty without the right
 * to the list of clients. */
export function useClientNames(enabled = true) {
  const company = useCompany();
  const clients = useApi<{ clients: Client[] }>(
    ["clients", company.public_id, ""],
    `/c/${company.public_id}/clients?q=`,
    useCan()("client.list") && enabled,
  );
  return new Map((clients.data?.clients ?? []).map((c) => [c.id, clientName(c)]));
}
