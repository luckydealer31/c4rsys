import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useState } from "react";

import { api, type ApiError } from "../../api/client";
import { useApi } from "../../api/queries";
import type {
  Company,
  Counterparty,
  DueRule,
  FitKind,
  Location,
  MaintenanceGroup,
  MaintenanceGroupDetail,
  MyWorks,
  OperationFit,
  QueueJob,
  ServiceFit,
  ServiceOperation,
  ServicePost,
  ServiceRate,
  ServiceWork,
  ServiceWorkGroup,
  ServiceWorkSet,
  SystemWork,
} from "../../api/types";
import { useCan, useCompany } from "../../layout/CompanyShell";
import { deviceTimeZone } from "../../time";

export const FINAL_STATES: ServiceOperation["state"][] = ["works_done", "cancelled", "terminated"];
export const HOLDING_STATES: ServiceOperation["state"][] = ["accepted", "in_progress"];

export function useSystemWorks() {
  const company = useCompany();
  return useApi<{ system_works: SystemWork[] }>(
    ["service-system-works", company.public_id],
    `/c/${company.public_id}/service/system-works`,
  );
}

export function useServiceWorks() {
  const company = useCompany();
  return useApi<{ works: ServiceWork[] }>(["service-works", company.public_id], `/c/${company.public_id}/service/works`);
}

export function useWorkGroups() {
  const company = useCompany();
  return useApi<{ groups: ServiceWorkGroup[] }>(["service-work-groups", company.public_id], `/c/${company.public_id}/service/work-groups`);
}

export function useWorkSets() {
  const company = useCompany();
  return useApi<{ sets: ServiceWorkSet[] }>(["service-work-sets", company.public_id], `/c/${company.public_id}/service/work-sets`);
}

export function useServiceFits() {
  const company = useCompany();
  return useApi<{ fits: ServiceFit[]; kinds: FitKind[] }>(["service-fits", company.public_id], `/c/${company.public_id}/service/fits`);
}

export function useMaintenanceGroups(enabled = true) {
  const company = useCompany();
  return useApi<{ groups: MaintenanceGroup[] }>(["maintenance-groups", company.public_id], `/c/${company.public_id}/service/maintenance-groups`, enabled);
}

export function useMaintenanceGroup(id: string) {
  const company = useCompany();
  return useApi<MaintenanceGroupDetail>(["maintenance-groups", company.public_id, id], `/c/${company.public_id}/service/maintenance-groups/${id}`);
}

/** After the rules of a vehicle or of a group were changed. */
export function useMaintenanceRefresh() {
  const queryClient = useQueryClient();
  return () => Promise.all(["maintenance", "maintenance-due", "maintenance-groups"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}

/** The rules of the vehicles that are required or soon (§ 9.1.10, § 9.1.13). */
export function useMaintenanceDue(enabled = true) {
  const company = useCompany();
  const may = useCan()("vehicle.view");
  return useApi<{ due: DueRule[] }>(["maintenance-due", company.public_id], `/c/${company.public_id}/service/maintenance-due`, enabled && may);
}

export function useOperationFit(id: string, enabled = true) {
  const company = useCompany();
  return useApi<OperationFit>(["service-operation-fit", company.public_id, id], `/c/${company.public_id}/service/operations/${id}/fit`, enabled);
}

export function useServiceRates() {
  const company = useCompany();
  return useApi<{ rates: ServiceRate[] }>(["service-rates", company.public_id], `/c/${company.public_id}/service/rates`);
}

export function useServicePosts() {
  const company = useCompany();
  return useApi<{ posts: ServicePost[] }>(["service-posts", company.public_id], `/c/${company.public_id}/service/posts`);
}

export function useServiceOperations(query = "", enabled = true) {
  const company = useCompany();
  return useApi<{ operations: ServiceOperation[] }>(
    ["service-operations", company.public_id, query],
    `/c/${company.public_id}/service/operations${query ? `?${query}` : ""}`,
    enabled,
  );
}

export function useServiceOperation(id: string | undefined) {
  const company = useCompany();
  return useApi<{ operation: ServiceOperation }>(
    ["service-operation", company.public_id, id],
    `/c/${company.public_id}/service/operations/${id}`,
    Boolean(id),
  );
}

export function useServiceQueue(enabled = true) {
  const company = useCompany();
  return useApi<{ jobs: QueueJob[] }>(["service-queue", company.public_id], `/c/${company.public_id}/service/queue`, enabled);
}

/** The works of the employee themself. The phone lies by the vehicle with the page open: what was
 * appointed meanwhile comes by itself. */
export function useMyWorks() {
  const company = useCompany();
  return useQuery<MyWorks, ApiError>({
    queryKey: ["service-my-works", company.public_id],
    queryFn: () => api<MyWorks>(`/c/${company.public_id}/service/my-works`),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}

export function useExecutors(enabled = true) {
  const company = useCompany();
  return useApi<{ employees: { id: string; name: string }[] }>(
    ["service-executors", company.public_id],
    `/c/${company.public_id}/service/executors`,
    enabled,
  );
}

/** Active counterparties: external contractors of the service (§ 16.6.1). */
export function useContractors(enabled = true) {
  const company = useCompany();
  return useApi<{ counterparties: Counterparty[] }>(
    ["counterparties", company.public_id, "", false],
    `/c/${company.public_id}/counterparties?q=&state=active`,
    enabled,
  );
}

/** Whether a name passes the search of the section. */
export function named(item: { name: string }, q: string): boolean {
  return item.name.toLowerCase().includes(q.trim().toLowerCase());
}

/** Locations with an enabled service context (§ 16.2.2). */
export function serviceLocations(locations: Location[] | undefined): Location[] {
  return (locations ?? []).filter(
    (l) => l.state !== "deactivated" && l.contexts.some((c) => c.type === "service" && c.state === "enabled"),
  );
}

export function zoneOf(location: Location | undefined, company: Company): string {
  return location?.timezone ?? company.timezone ?? deviceTimeZone();
}

/** Whether the prices of the catalog are seen (customer's decision of 26.12.2026): with the right,
 * or by whoever changes them. The server sends them empty to the others. */
export function useCatalogPrices(): boolean {
  const can = useCan();
  return can("service.price.view") || can("service.price") || can("service.catalog");
}

/** What a work costs, or how long it takes; nothing — for one who does not see the prices. */
export function workTerms(work: Pick<ServiceWork, "pricing" | "price" | "hours" | "currency">, t: TFunction, prices: boolean): string {
  if (work.pricing === "hours") {
    return work.hours ? t("service.terms_hours", { hours: Number(work.hours) }) : t("service.terms_hours_unknown");
  }
  if (!prices) return "";
  return work.price !== null ? `${Number(work.price)} ${work.currency}` : t("service.price_unknown");
}

export function price(value: string | null, currency: string, t: TFunction): string {
  return value === null ? t("service.price_unknown") : `${Number(value)} ${currency}`;
}

/** Invalidates what a command on an operation changes. */
export const OPERATION_KEYS = [
  "service-operations",
  "service-operation",
  "service-schedule",
  "service-queue",
  "service-my-works",
  "vehicle-service-history",
  "maintenance-due",
  "maintenance-groups",
  "parts-stock",
  "service-operation-fit",
  "service-findings",
  "service-vehicle-findings",
  "orders",
  "order",
  "vehicles",
] as const;

/** What a decision on a finding changes: also the restriction and the warning at the issue. */
export const FINDING_KEYS = [...OPERATION_KEYS, "vehicle", "vehicle-warnings"] as const;

/** What a command on an operation answers. */
export type OperationAnswer = { operation: ServiceOperation };

/** Everything a command on an operation changes is read again. The card takes the operation from the
 * answer first: what is pressed next goes with its version, however long the reading lasts. */
export function useOperationRefresh(more: readonly string[] = []) {
  const queryClient = useQueryClient();
  const company = useCompany();
  return async (answer?: OperationAnswer) => {
    if (answer) {
      const { operation } = answer;
      const queryKey = ["service-operation", company.public_id, operation.id];
      // A reading begun before the command would bring the operation as it was.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, { operation });
    }
    await Promise.all([...OPERATION_KEYS, ...more].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  };
}

/** For what does not take the answer of a command: its button is held until the change is read, or
 * a second press would do the same once more. */
export function useHeld(): [boolean, (reading: Promise<unknown>) => Promise<void>] {
  const [held, setHeld] = useState(false);
  async function hold(reading: Promise<unknown>) {
    setHeld(true);
    try {
      await reading;
    } finally {
      setHeld(false);
    }
  }
  return [held, hold];
}
