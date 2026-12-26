import { useQuery, useQueryClient } from "@tanstack/react-query";

import { api, type ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type { Company, Location, TyreBoard, TyreCatalog, TyresNow, TyreVisit } from "../../api/types";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { deviceTimeZone } from "../../time";

export const FINAL: TyreVisit["state"][] = ["done", "cancelled"];

export function useTyreCatalog() {
  const company = useCompany();
  return useApi<TyreCatalog>(["tyre-catalog", company.public_id], `/c/${company.public_id}/tyres/catalog`);
}

/** The location now. The page stays open at the posts all day: what the others have done comes by
 * itself. */
export function useTyreBoard(locationId: string | undefined) {
  const company = useCompany();
  return useQuery<TyreBoard, ApiError>({
    queryKey: ["tyre-board", company.public_id, locationId],
    queryFn: () => api<TyreBoard>(`/c/${company.public_id}/tyres/board?location_id=${locationId}`),
    enabled: Boolean(locationId),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 20_000,
  });
}

/** Today in all the locations: the dashboard. */
export function useTyresNow() {
  const company = useCompany();
  return useQuery<TyresNow, ApiError>({
    queryKey: ["tyres-now", company.public_id],
    queryFn: () => api<TyresNow>(`/c/${company.public_id}/tyres/now`),
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}

export function useTyreVisits(query: string) {
  const company = useCompany();
  return useApi<{ visits: TyreVisit[] }>(["tyre-visits", company.public_id, query], `/c/${company.public_id}/tyres/visits?${query}`);
}

export function useTyreVisit(id: string | undefined) {
  const company = useCompany();
  return useApi<{ visit: TyreVisit }>(["tyre-visit", company.public_id, id], `/c/${company.public_id}/tyres/visits/${id}`, Boolean(id));
}

export function useTyreExecutors(enabled = true) {
  const company = useCompany();
  return useApi<{ me: string | null; employees: { id: string; name: string }[] }>(
    ["tyre-executors", company.public_id],
    `/c/${company.public_id}/tyres/executors`,
    enabled,
  );
}

/** Locations where the tyre fitting is switched on (customer's decision of 26.12.2026). */
export function tyreLocations(locations: Location[] | undefined): Location[] {
  return (locations ?? []).filter(
    (l) => l.state !== "deactivated" && l.contexts.some((c) => c.type === "tyres" && c.state === "enabled"),
  );
}

export function zoneOf(location: Location | undefined, company: Company): string {
  return location?.timezone ?? company.timezone ?? deviceTimeZone();
}

/** Whether the prices are seen: the server sends them empty to the others. */
export function usePrices(): boolean {
  const can = useCan();
  return can("tyres.price.view") || can("tyres.price") || can("tyres.catalog");
}

const VISIT_KEYS = ["tyre-board", "tyres-now", "tyre-visits", "tyre-visit", "tyre-intake", "orders", "order", "vehicles", "clients"] as const;

/** Everything a command on a visit changes is read again. */
export function useVisitRefresh() {
  const queryClient = useQueryClient();
  return () => Promise.all(VISIT_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}
